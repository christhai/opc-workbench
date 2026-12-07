import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SkillsOverviewService,
  SkillsStore,
  changeSummary,
  classifySkill,
  describeSkill,
  diffTrees,
  jobsUsingSkill,
  parseFrontmatter,
  pickVersion,
  treeRev,
} from '../src/plugins/openclaw/skillsOverview';
import { WorkLogStore } from '../src/services/workLog';

const DAY = 86_400_000;

describe('pure helpers', () => {
  it('parses front matter and falls back to the first paragraph for the summary', () => {
    expect(parseFrontmatter('---\nname: "my-skill"\nversion: 1.2.0\ndescription: 做事情\n---\n# T\n').meta).toEqual({ name: 'my-skill', version: '1.2.0', description: '做事情' });
    expect(parseFrontmatter('# 没有前言').meta).toEqual({});
    const d = describeSkill('# Skill: Cloud Backup (S3)\n\n## Description\nThis skill backs up state.\n\nMore text.', 'cloud-backup');
    expect(d.title).toBe('Cloud Backup (S3)');
    expect(d.description).toBe('This skill backs up state.');
    expect(describeSkill('---\nname: x\ndescription: ' + '长'.repeat(400) + '\n---\n', 'x').description.length).toBeLessThanOrEqual(220);
  });

  it('classifies own vs third-party skills', () => {
    const base = { name: 's', root: 'agent' as const, meta: { hasFile: false }, frontmatter: {} };
    expect(classifySkill(base).kind).toBe('own');
    vi.stubEnv('OPENCLAW_LOCAL_OWNER', 'local-owner');
    expect(classifySkill({ ...base, meta: { owner: 'local-owner', hasFile: true } }).kind).toBe('own');
    vi.unstubAllEnvs();
    expect(classifySkill({ ...base, meta: { commit: 'local', hasFile: true } }).kind).toBe('own');
    expect(classifySkill({ ...base, meta: { owner: 'steipete', hasFile: true } })).toEqual({ kind: 'third-party', sourceLabel: 'ClawHub 安装 · steipete' });
    expect(classifySkill({ ...base, meta: { hasFile: true } }).kind).toBe('third-party');
    expect(classifySkill({ ...base, frontmatter: { homepage: 'https://github.com/x/y' } }).kind).toBe('third-party');
    expect(classifySkill({ ...base, frontmatter: { author: 'aviclaw' } }).sourceLabel).toBe('第三方 · aviclaw');
    expect(classifySkill({ ...base, root: 'managed' }).kind).toBe('third-party');
    expect(classifySkill({ ...base, meta: { owner: 'x', hasFile: true }, overrides: { own: ['s'] } }).kind).toBe('own');
    expect(classifySkill({ ...base, overrides: { thirdParty: ['s'] } }).kind).toBe('third-party');
  });

  it('picks the version from SKILL.md first, then _meta.json', () => {
    expect(pickVersion({ version: '2.0' }, { latestVersion: '1.0.0' })).toEqual({ version: '2.0', source: 'SKILL.md' });
    expect(pickVersion({}, { latestVersion: '1.0.0', version: '0.9' })).toEqual({ version: '1.0.0', source: '_meta.json' });
    expect(pickVersion({}, {})).toEqual({ version: null, source: null });
  });

  it('computes a stable tree fingerprint and file-level diffs', () => {
    expect(treeRev({ a: '1', b: '2' })).toBe(treeRev({ b: '2', a: '1' }));
    expect(treeRev({ a: '1' })).not.toBe(treeRev({ a: '2' }));
    const d = diffTrees({ a: '1', b: '2', c: '3' }, { a: '1', b: 'x', d: '4' });
    expect(d).toEqual({ added: ['d'], modified: ['b'], removed: ['c'] });
    expect(changeSummary({ added: ['x/new.js'], modified: ['a.py', 'b.py', 'c.py', 'd.py'], removed: [] })).toBe('改了 5 个文件（新增 1、修改 4）：new.js、a.py、b.py、c.py 等');
  });
});

describe('overview scan', () => {
  let dir: string;
  let store: WorkLogStore;
  let home: string;
  const now = Date.now();

  const write = (rel: string, text: string, ageDays = 0) => {
    const p = join(home, rel);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, text);
    const t = new Date(now - ageDays * DAY);
    utimesSync(p, t, t);
  };
  const service = (overridesPath: string | null = null) => new SkillsOverviewService(new SkillsStore(store), { home, dbPath: join(dir, 'openclaw.sqlite'), overridesPath });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'skills-'));
    home = join(dir, 'oc');
    store = new WorkLogStore(join(dir, 'w.sqlite'));
    write('agents/ops/workspace/skills/mine/SKILL.md', '---\nname: mine\ndescription: 我自己写的技能\nversion: 1.1.0\n---\n# Mine\n', 1);
    write('agents/ops/workspace/skills/mine/run.js', 'console.log(1)', 1);
    write('agents/ops/workspace/skills/mine/node_modules/x/i.js', 'junk', 1);
    write('agents/ops/workspace/skills/mine/old.js.bak-2026', 'old', 1);
    write('agents/ops/workspace/skills/hub/SKILL.md', '---\nname: hub\ndescription: 装来的\n---\n', 30);
    write('agents/ops/workspace/skills/hub/_meta.json', JSON.stringify({ owner: 'someone', slug: 'hub', latest: { version: '3.0.1' } }), 30);
    write('agents/ops/workspace/skills/not-a-skill/readme.md', 'x', 1);
    write('skills/bailian-cli/SKILL.md', '---\nname: bailian-cli\ndescription: 官方\n---\n', 5);
    write('workspace/skills/mine/SKILL.md', '---\nname: mine\ndescription: 我自己写的技能\nversion: 1.1.0\n---\n# Mine\n', 20);
    write('workspace/skills/mine/run.js', 'console.log(0)', 20);
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('lists own and third-party skills separately, with versions, rev, sources and ignores junk', () => {
    const o = service().getOverview({ now });
    expect(o.skills.map((s) => [s.name, s.kind])).toEqual([['mine', 'own'], ['bailian-cli', 'third-party'], ['hub', 'third-party']]);
    const mine = o.skills[0];
    expect(mine).toMatchObject({ description: '我自己写的技能', version: '1.1.0', versionSource: 'SKILL.md', fileCount: 2, scripts: ['run.js'], sourceLabel: '本地编写' });
    expect(mine.rev).toMatch(/^[0-9a-f]{7}$/);
    const hub = o.skills.find((s) => s.name === 'hub')!;
    expect(hub).toMatchObject({ version: '3.0.1', versionSource: '_meta.json', rev: null, recentFiles: [] });
    expect(hub.sourceLabel).toContain('someone');
    expect(o.totals).toEqual({ own: 1, thirdParty: 2, changedLast7d: 1, drift: 1 });
  });

  it('shows recently modified files (by mtime) and which copies exist', () => {
    const mine = service().getOverview({ now }).skills[0];
    expect(mine.agents).toEqual(['ops', 'main']);
    expect(mine.recentFiles.map((f) => f.path).sort()).toEqual(['SKILL.md', 'run.js']);
    expect(mine.copies[0].agent).toBe('ops');
  });

  it('flags copies that differ and says which one is newer', () => {
    const mine = service().getOverview({ now }).skills[0];
    expect(mine.drift).toEqual({ newerAgent: 'ops', differentFiles: 1 });
    write('workspace/skills/mine/run.js', 'console.log(1)', 19);
    expect(service().getOverview({ now, refresh: true }).skills[0].drift).toBeNull();
  });

  it('records a baseline first, then a change record with file lists when a skill changes', () => {
    const svc = service();
    expect(svc.getOverview({ now }).skills[0].changes).toEqual([]);
    write('agents/ops/workspace/skills/mine/run.js', 'console.log(2)', 0);
    write('agents/ops/workspace/skills/mine/new.sh', 'echo', 0);
    const [c] = svc.getOverview({ now: now + 1000, refresh: true }).skills[0].changes;
    expect(c).toMatchObject({ agent: 'ops', added: ['new.sh'], modified: ['run.js'], removed: [] });
    expect(c.summary).toBe('改了 2 个文件（新增 1、修改 1）：new.sh、run.js');
    expect(c.fromRev).not.toBe(c.toRev);
    expect(Math.abs(c.at - now)).toBeLessThan(5000);
    expect(svc.getOverview({ now: now + 2000, refresh: true }).skills[0].changes).toHaveLength(1);
  });

  it('uses hand-written Chinese notes and manual own/third-party overrides from the overrides file', () => {
    const file = join(dir, 'overrides.json');
    writeFileSync(file, JSON.stringify({ own: ['hub'], notes: { mine: '我手写的中文摘要' } }));
    const o = service(file).getOverview({ now });
    expect(o.skills.find((s) => s.name === 'mine')?.description).toBe('我手写的中文摘要');
    expect(o.skills.find((s) => s.name === 'hub')).toMatchObject({ kind: 'own', sourceLabel: '本地编写（手动指定）' });
    expect(service(join(dir, 'missing.json')).getOverview({ now }).skills.find((s) => s.name === 'mine')?.description).toBe('我自己写的技能');
  });

  it('caches for a short while unless refreshed', () => {
    const svc = service();
    const a = svc.getOverview({ now });
    write('agents/ops/workspace/skills/mine/extra.py', 'x');
    expect(svc.getOverview({ now: now + 5000 })).toBe(a);
    expect(svc.getOverview({ now: now + 5000, refresh: true })).not.toBe(a);
  });

  it('finds scheduled jobs that use a skill without reading their prompts', () => {
    const dbPath = join(dir, 'openclaw.sqlite');
    const db = new Database(dbPath);
    db.exec('CREATE TABLE cron_jobs (job_id TEXT, name TEXT, enabled INTEGER, payload_message TEXT)');
    const ins = db.prepare('INSERT INTO cron_jobs VALUES (?, ?, ?, ?)');
    ins.run('1', '每日一题知乎', 1, '{"argv":["sh","-lc","sh /x/skills/mine/run.sh"]}');
    ins.run('2', '停用的任务', 0, 'node skills/mine/run.js');
    ins.run('3', '不相关', 1, 'node skills/mine2/run.js');
    ins.run('4', '提示词里有密码', 1, 'password=hunter2 并且 skills/mine/ 被使用');
    db.close();
    expect(jobsUsingSkill(dbPath, 'mine')).toEqual([{ id: '4', name: '提示词里有密码' }, { id: '1', name: '每日一题知乎' }]);
    const mine = service().getOverview({ now }).skills[0];
    expect(mine.usedByJobs.map((j) => j.name)).toEqual(['提示词里有密码', '每日一题知乎']);
    expect(JSON.stringify(mine)).not.toContain('hunter2');
    expect(jobsUsingSkill(join(dir, 'nope.sqlite'), 'mine')).toEqual([]);
  });
});
