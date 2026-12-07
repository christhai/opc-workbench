import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';
import type { WorkLogStore } from '../../services/workLog';

/**
 * OpenClaw 技能总览（只读）。
 *
 * 扫描 OpenClaw 各个 agent 工作区、main 工作区和托管目录里的 skills，把“本机自己写的”和“第三方 / 官方安装的”分开，
 * 给每个技能整理：摘要、版本号（SKILL.md / _meta.json）、内容指纹 rev、最近修改、最近改了哪些文件、各个副本是否一致、被哪些定时任务用到。
 * 技能文件内容只用来算指纹和读 SKILL.md 的说明，不会把脚本内容返回给页面。
 * 定时任务只用“提示词里是否出现 skills/<名字>/”这种 SQL 判断，提示词本身不会被读出来。
 */

export interface SkillsConfig {
  home: string;
  dbPath: string;
  overridesPath: string | null;
}

export function defaultSkillsConfig(env: NodeJS.ProcessEnv = process.env): SkillsConfig {
  const home = env.OPENCLAW_HOME || join(homedir(), '.openclaw');
  return {
    home,
    dbPath: env.OPENCLAW_DB_PATH || join(home, 'state', 'openclaw.sqlite'),
    overridesPath: env.WORKBENCH_SKILL_OVERRIDES || null,
  };
}

export type SkillKind = 'own' | 'third-party';

export interface SkillCopy {
  agent: string;
  path: string;
  rev: string | null;
  lastModified: number;
  fileCount: number;
}

export interface SkillChange {
  at: number;
  agent: string;
  fromRev: string;
  toRev: string;
  added: string[];
  modified: string[];
  removed: string[];
  summary: string;
}

export interface SkillEntry {
  name: string;
  kind: SkillKind;
  sourceLabel: string;
  title: string;
  description: string;
  version: string | null;
  versionSource: 'SKILL.md' | '_meta.json' | null;
  rev: string | null;
  lastModified: number;
  fileCount: number;
  scripts: string[];
  agents: string[];
  copies: SkillCopy[];
  drift: { newerAgent: string; differentFiles: number } | null;
  recentFiles: Array<{ path: string; at: number; agent: string }>;
  changes: SkillChange[];
  usedByJobs: Array<{ id: string; name: string }>;
}

export interface SkillsOverview {
  generatedAt: string;
  skills: SkillEntry[];
  totals: { own: number; thirdParty: number; changedLast7d: number; drift: number };
}

// ---------------------------------------------------------------- pure helpers

export function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return { meta, body: text.slice(m[0].length) };
}

export function summarizeText(text: string, max = 220): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function describeSkill(skillMd: string, dirName: string): { title: string; description: string; meta: Record<string, string> } {
  const { meta, body } = parseFrontmatter(skillMd);
  const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.replace(/^Skill:\s*/i, '').trim();
  let description = meta.description && !/^[>|]-?$/.test(meta.description) ? meta.description : '';
  if (!description) {
    const paragraphs = body
      .split(/\n\s*\n/)
      .map((p) => p.split('\n').filter((l) => !l.trim().startsWith('#')).join(' ').trim())
      .filter((p) => p && !p.startsWith('```'));
    description = paragraphs[0] ?? '';
  }
  return { title: meta.name || heading || dirName, description: summarizeText(description), meta };
}

export interface SkillOverrides {
  own?: string[];
  thirdParty?: string[];
  /** 手写的中文一句话摘要，优先于 SKILL.md 里的说明 */
  notes?: Record<string, string>;
}

export function classifySkill(input: {
  name: string;
  root: 'agent' | 'main' | 'managed';
  meta: { owner?: string; commit?: string; slug?: string; hasFile: boolean };
  frontmatter: Record<string, string>;
  overrides?: SkillOverrides;
}): { kind: SkillKind; sourceLabel: string } {
  const { name, root, meta, frontmatter, overrides } = input;
  if (overrides?.own?.includes(name)) return { kind: 'own', sourceLabel: '本地编写（手动指定）' };
  if (overrides?.thirdParty?.includes(name)) return { kind: 'third-party', sourceLabel: '第三方（手动指定）' };
  if (root === 'managed') return { kind: 'third-party', sourceLabel: 'OpenClaw 托管（官方 / 注册表安装）' };
  const localOwner = (process.env.OPENCLAW_LOCAL_OWNER || '').trim();
  if ((localOwner && meta.owner === localOwner) || meta.commit === 'local') return { kind: 'own', sourceLabel: '本地编写' };
  if (meta.hasFile) return { kind: 'third-party', sourceLabel: meta.owner ? `ClawHub 安装 · ${meta.owner}` : 'ClawHub 安装' };
  const author = frontmatter.author;
  if (frontmatter.homepage || (author && author !== localOwner)) return { kind: 'third-party', sourceLabel: author ? `第三方 · ${author}` : '第三方' };
  return { kind: 'own', sourceLabel: '本地编写' };
}

export function pickVersion(frontmatter: Record<string, string>, meta: { version?: string; latestVersion?: string }): { version: string | null; source: 'SKILL.md' | '_meta.json' | null } {
  if (frontmatter.version) return { version: frontmatter.version, source: 'SKILL.md' };
  const v = meta.latestVersion || meta.version;
  return v ? { version: v, source: '_meta.json' } : { version: null, source: null };
}

export interface FileInfo {
  rel: string;
  abs: string;
  size: number;
  mtimeMs: number;
}

const SKIP_DIRS = new Set(['node_modules', '__pycache__', '.git', '.DS_Store']);
const SKIP_FILE = /(\.bak(-\d+)?$|\.orig$|\.pyc$|^\.DS_Store$|~$)/;

export function listFiles(dir: string): FileInfo[] {
  const out: FileInfo[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(join(d, e.name));
      } else if (e.isFile() && !SKIP_FILE.test(e.name)) {
        const abs = join(d, e.name);
        const st = statSync(abs);
        out.push({ rel: relative(dir, abs).split(sep).join('/'), abs, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
  };
  walk(dir);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

const hashCache = new Map<string, string>();

export function fileHash(f: FileInfo): string {
  const key = `${f.abs}|${f.mtimeMs}|${f.size}`;
  const hit = hashCache.get(key);
  if (hit) return hit;
  const h = f.size > 2_000_000 ? `big:${f.size}` : createHash('sha1').update(readFileSync(f.abs)).digest('hex');
  hashCache.set(key, h);
  return h;
}

export function treeRev(hashes: Record<string, string>): string {
  const h = createHash('sha1');
  for (const k of Object.keys(hashes).sort()) h.update(`${k}\0${hashes[k]}\n`);
  return h.digest('hex').slice(0, 7);
}

export function diffTrees(prev: Record<string, string>, next: Record<string, string>): { added: string[]; modified: string[]; removed: string[] } {
  const added = Object.keys(next).filter((k) => !(k in prev));
  const removed = Object.keys(prev).filter((k) => !(k in next));
  const modified = Object.keys(next).filter((k) => k in prev && prev[k] !== next[k]);
  return { added: added.sort(), modified: modified.sort(), removed: removed.sort() };
}

export function changeSummary(d: { added: string[]; modified: string[]; removed: string[] }): string {
  const total = d.added.length + d.modified.length + d.removed.length;
  const names = [...d.added, ...d.modified, ...d.removed].slice(0, 4).map((p) => p.split('/').pop());
  const parts = [d.added.length ? `新增 ${d.added.length}` : '', d.modified.length ? `修改 ${d.modified.length}` : '', d.removed.length ? `删除 ${d.removed.length}` : ''].filter(Boolean);
  return `改了 ${total} 个文件（${parts.join('、')}）：${names.join('、')}${total > 4 ? ' 等' : ''}`;
}

// ---------------------------------------------------------------- snapshot store

interface ChangeRow {
  at: number;
  agent: string;
  from_rev: string;
  to_rev: string;
  added: string;
  modified: string;
  removed: string;
}

export class SkillsStore {
  constructor(private readonly store: WorkLogStore) {
    const db = store.database;
    db.exec(`CREATE TABLE IF NOT EXISTS skill_snapshots (skey TEXT PRIMARY KEY, rev TEXT NOT NULL, files_json TEXT NOT NULL, seen_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS skill_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, skey TEXT NOT NULL, name TEXT NOT NULL, agent TEXT NOT NULL, at INTEGER NOT NULL, from_rev TEXT NOT NULL, to_rev TEXT NOT NULL, added TEXT NOT NULL, modified TEXT NOT NULL, removed TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_skill_changes_name ON skill_changes (name, at DESC);`);
  }

  /** 第一次见到只记基线；以后指纹变了就记一条变更（时间取被改文件里最新的修改时间）。 */
  observe(skey: string, name: string, agent: string, rev: string, hashes: Record<string, string>, mtimes: Record<string, number>, now: number): SkillChange | null {
    const db = this.store.database;
    const prev = db.prepare('SELECT rev, files_json AS files FROM skill_snapshots WHERE skey = ?').get(skey) as { rev: string; files: string } | undefined;
    const save = () => db.prepare('INSERT INTO skill_snapshots (skey, rev, files_json, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(skey) DO UPDATE SET rev = excluded.rev, files_json = excluded.files_json, seen_at = excluded.seen_at').run(skey, rev, JSON.stringify(hashes), now);
    if (!prev) {
      save();
      return null;
    }
    if (prev.rev === rev) return null;
    const d = diffTrees(JSON.parse(prev.files) as Record<string, string>, hashes);
    const touched = [...d.added, ...d.modified].map((p) => mtimes[p] ?? 0);
    const at = touched.length ? Math.round(Math.max(...touched)) : now;
    db.prepare('INSERT INTO skill_changes (skey, name, agent, at, from_rev, to_rev, added, modified, removed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(skey, name, agent, at, prev.rev, rev, JSON.stringify(d.added), JSON.stringify(d.modified), JSON.stringify(d.removed));
    save();
    return { at, agent, fromRev: prev.rev, toRev: rev, ...d, summary: changeSummary(d) };
  }

  changes(name: string, limit = 8): SkillChange[] {
    const rows = this.store.database.prepare('SELECT at, agent, from_rev, to_rev, added, modified, removed FROM skill_changes WHERE name = ? ORDER BY at DESC, id DESC LIMIT ?').all(name, limit) as ChangeRow[];
    return rows.map((r) => {
      const d = { added: JSON.parse(r.added) as string[], modified: JSON.parse(r.modified) as string[], removed: JSON.parse(r.removed) as string[] };
      return { at: r.at, agent: r.agent, fromRev: r.from_rev, toRev: r.to_rev, ...d, summary: changeSummary(d) };
    });
  }
}

// ---------------------------------------------------------------- service

interface RootSpec {
  dir: string;
  agent: string;
  root: 'agent' | 'main' | 'managed';
}

export function skillRoots(home: string): RootSpec[] {
  const roots: RootSpec[] = [];
  const agentsDir = join(home, 'agents');
  if (existsSync(agentsDir)) {
    for (const a of readdirSync(agentsDir, { withFileTypes: true })) {
      if (a.isDirectory()) roots.push({ dir: join(agentsDir, a.name, 'workspace', 'skills'), agent: a.name, root: 'agent' });
    }
  }
  roots.push({ dir: join(home, 'workspace', 'skills'), agent: 'main', root: 'main' }, { dir: join(home, 'skills'), agent: 'managed', root: 'managed' });
  return roots.filter((r) => existsSync(r.dir));
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function jobsUsingSkill(dbPath: string, name: string): Array<{ id: string; name: string }> {
  if (!existsSync(dbPath)) return [];
  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const like = `%skills/${name.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`;
    // 只取任务 id 和名字；提示词内容不会被读出来
    return db.prepare("SELECT job_id AS id, name FROM cron_jobs WHERE enabled = 1 AND payload_message LIKE ? ESCAPE '\\' ORDER BY name").all(like) as Array<{ id: string; name: string }>;
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export class SkillsOverviewService {
  private cache: { at: number; value: SkillsOverview } | null = null;

  constructor(
    private readonly store: SkillsStore,
    private readonly config: SkillsConfig = defaultSkillsConfig(),
  ) {}

  getOverview(opts: { refresh?: boolean; now?: number } = {}): SkillsOverview {
    const now = opts.now ?? Date.now();
    if (!opts.refresh && this.cache && now - this.cache.at < 20_000) return this.cache.value;
    const value = this.scan(now);
    this.cache = { at: now, value };
    return value;
  }

  private scan(now: number): SkillsOverview {
    const overrides = this.config.overridesPath ? readJson<SkillOverrides>(this.config.overridesPath) ?? undefined : undefined;
    const byName = new Map<string, Array<{ spec: RootSpec; dir: string }>>();
    for (const spec of skillRoots(this.config.home)) {
      for (const e of readdirSync(spec.dir, { withFileTypes: true })) {
        const dir = join(spec.dir, e.name);
        if (e.isDirectory() && existsSync(join(dir, 'SKILL.md'))) {
          byName.set(e.name, [...(byName.get(e.name) ?? []), { spec, dir }]);
        }
      }
    }

    const skills: SkillEntry[] = [];
    for (const [name, locations] of byName) {
      const first = locations[0];
      const described = describeSkill(readFileSync(join(first.dir, 'SKILL.md'), 'utf8'), name);
      const metaFile = readJson<{ owner?: string; version?: string; slug?: string; latest?: { version?: string; commit?: string } }>(join(first.dir, '_meta.json'));
      const { kind, sourceLabel } = classifySkill({
        name,
        root: first.spec.root,
        meta: { owner: metaFile?.owner, commit: metaFile?.latest?.commit, slug: metaFile?.slug, hasFile: !!metaFile },
        frontmatter: described.meta,
        overrides,
      });
      const { version, source } = pickVersion(described.meta, { version: metaFile?.version, latestVersion: metaFile?.latest?.version });

      const copies: SkillCopy[] = [];
      const trees = new Map<string, Record<string, string>>();
      const filesByAgent = new Map<string, FileInfo[]>();
      for (const loc of locations) {
        const files = listFiles(loc.dir);
        filesByAgent.set(loc.spec.agent, files);
        const newest = files.reduce((m, f) => Math.max(m, f.mtimeMs), 0);
        let rev: string | null = null;
        if (kind === 'own') {
          const hashes: Record<string, string> = {};
          const mtimes: Record<string, number> = {};
          for (const f of files) {
            hashes[f.rel] = fileHash(f);
            mtimes[f.rel] = f.mtimeMs;
          }
          rev = treeRev(hashes);
          trees.set(loc.spec.agent, hashes);
          this.store.observe(`${loc.spec.agent}:${name}`, name, loc.spec.agent, rev, hashes, mtimes, now);
        }
        copies.push({ agent: loc.spec.agent, path: loc.dir, rev, lastModified: Math.round(newest), fileCount: files.length });
      }
      copies.sort((a, b) => b.lastModified - a.lastModified);
      const primary = copies[0];

      let drift: SkillEntry['drift'] = null;
      if (kind === 'own' && copies.length > 1 && new Set(copies.map((c) => c.rev)).size > 1) {
        const base = trees.get(primary.agent) ?? {};
        const different = Math.max(
          ...copies.slice(1).filter((c) => c.rev !== primary.rev).map((c) => {
            const d = diffTrees(trees.get(c.agent) ?? {}, base);
            return d.added.length + d.modified.length + d.removed.length;
          }),
        );
        drift = { newerAgent: primary.agent, differentFiles: different };
      }

      const files = filesByAgent.get(primary.agent) ?? [];
      const weekAgo = now - 14 * 86_400_000;
      const recentFiles = kind === 'own' ? files.filter((f) => f.mtimeMs >= weekAgo && f.rel !== '_meta.json').sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 8).map((f) => ({ path: f.rel, at: Math.round(f.mtimeMs), agent: primary.agent })) : [];
      const changes = kind === 'own' ? this.store.changes(name) : [];
      skills.push({
        name,
        kind,
        sourceLabel,
        title: described.title,
        description: overrides?.notes?.[name] ?? described.description,
        version,
        versionSource: source,
        rev: primary.rev,
        lastModified: primary.lastModified,
        fileCount: primary.fileCount,
        scripts: files.filter((f) => /\.(js|mjs|ts|py|sh)$/.test(f.rel) && !f.rel.includes('tests/') && !f.rel.includes('node_modules/')).map((f) => f.rel).slice(0, 12),
        agents: copies.map((c) => c.agent),
        copies,
        drift,
        recentFiles,
        changes,
        usedByJobs: kind === 'own' ? jobsUsingSkill(this.config.dbPath, name) : [],
      });
    }

    skills.sort((a, b) => (a.kind === b.kind ? b.lastModified - a.lastModified : a.kind === 'own' ? -1 : 1));
    const own = skills.filter((s) => s.kind === 'own');
    return {
      generatedAt: new Date(now).toISOString(),
      skills,
      totals: {
        own: own.length,
        thirdParty: skills.length - own.length,
        changedLast7d: own.filter((s) => now - s.lastModified <= 7 * 86_400_000).length,
        drift: own.filter((s) => s.drift).length,
      },
    };
  }
}
