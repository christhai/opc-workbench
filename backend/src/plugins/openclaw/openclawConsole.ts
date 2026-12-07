import Database from 'better-sqlite3';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statfsSync } from 'node:fs';
import { homedir, loadavg, cpus, totalmem, uptime } from 'node:os';
import { join } from 'node:path';
import { redactText } from '../../services/redact';

/**
 * OpenClaw console (read-only).
 *
 * Reads ONLY non-secret columns of cron_jobs / cron_run_logs from the OpenClaw state DB (opened read-only),
 * plus a few status files and local health probes. It never selects prompts (payload_message / job_json /
 * state_json) or run output (summary / entry_json), never opens the credentials DB and never reads openclaw.json.
 */

export interface OpenclawConfig {
  home: string;
  dbPath: string;
  backupDir: string;
  loginCheckPath: string;
  gatewayUrl: string;
  chrome9222Url: string;
  chrome18800Url: string;
}

export function defaultOpenclawConfig(env: NodeJS.ProcessEnv = process.env): OpenclawConfig {
  const home = env.OPENCLAW_HOME || join(homedir(), '.openclaw');
  return {
    home,
    dbPath: env.OPENCLAW_DB_PATH || join(home, 'state', 'openclaw.sqlite'),
    backupDir: env.OPENCLAW_BACKUP_DIR || join(homedir(), 'openclaw', 'local backups'),
    loginCheckPath:
      env.OPENCLAW_LOGIN_CHECK_PATH || '',
    gatewayUrl: env.OPENCLAW_GATEWAY_URL || 'http://127.0.0.1:18789/',
    chrome9222Url: env.OPENCLAW_CDP_URL || 'http://127.0.0.1:9222',
    chrome18800Url: env.OPENCLAW_CDP_18800_URL || 'http://127.0.0.1:18800',
  };
}

export type RunStatus = 'ok' | 'error' | 'other';
export type FailureReason = 'overloaded' | 'billing' | 'timeout' | 'command' | 'auth' | 'other';

export interface JobSummary {
  id: string;
  name: string;
  agent: string;
  enabled: boolean;
  kind: 'ai' | 'script';
  schedule: string;
  model: string | null;
  fallbacks: string[];
  nextRunAt: number | null;
  running: boolean;
  lastRunAt: number | null;
  lastStatus: string | null;
  consecutiveErrors: number;
  runs: number;
  ok: number;
  failed: number;
  successRate: number | null;
  avgDurationMs: number | null;
  tokens: number;
  cells: Array<{ date: string; ok: number; failed: number }>;
}

export interface AgentSummary {
  id: string;
  jobsTotal: number;
  jobsEnabled: number;
  runs7d: number;
  failed7d: number;
  successRate7d: number | null;
  avgDurationMs7d: number | null;
  tokens7d: number;
  lastRunAt: number | null;
}

export interface FailureItem {
  at: number;
  jobId: string;
  jobName: string;
  reason: FailureReason;
  message: string;
  durationMs: number | null;
  model: string | null;
}

export interface PublishPlatformActivity {
  platform: string;
  jobs: string[];
  enabledJobs: number;
  cells: Array<{ date: string; ok: number; failed: number }>;
  okTotal: number;
  failedTotal: number;
  lastOkAt: number | null;
  streakDays: number;
}

export interface OpenclawOverview {
  generatedAt: string;
  days: string[];
  publishActivity: PublishPlatformActivity[];
  dataSource: { available: boolean; error?: string; runsFrom: string | null; runsTo: string | null; runsCount: number };
  agents: AgentSummary[];
  jobs: JobSummary[];
  failures: FailureItem[];
  failureReasons: Array<{ reason: FailureReason; count: number }>;
  models: Array<{ provider: string; model: string; runs: number; ok: number; failed: number; tokens: number; fallbackRuns: number }>;
  upcoming: Array<{ jobId: string; name: string; agent: string; at: number }>;
  host: HostHealth;
  services: ServiceHealth;
  loginCheck: { checkedAt: string; ageHours: number; results: Array<{ id: string; name: string; state: string; detail: string }> } | null;
  backup: { ok: boolean; time: string; ageHours: number; snapshot: string | null; message: string; warnings: string[]; snapshots: number } | null;
}

export interface HostHealth {
  loadAvg: [number, number, number];
  cpuCount: number;
  uptimeHours: number;
  diskTotalGb: number | null;
  diskFreeGb: number | null;
  memTotalGb: number;
  memAvailableGb: number | null;
  swapUsedGb: number | null;
  openclawMemoryMb: Array<{ label: string; processes: number; rssMb: number }>;
}

export interface ServiceHealth {
  gateway: { up: boolean };
  chrome9222: { up: boolean; pages: number | null };
  chrome18800: { up: boolean; pages: number | null };
}

// ---------------------------------------------------------------- pure helpers

export function classifyFailure(error: string | null | undefined): FailureReason {
  const e = String(error || '').toLowerCase();
  if (!e) return 'other';
  if (/overloaded|server is busy|rate.?limit|429/.test(e)) return 'overloaded';
  if (/insufficient|billing|balance|402|quota/.test(e)) return 'billing';
  if (/timeout|timed out|etimedout/.test(e)) return 'timeout';
  if (/command exited|exit code|exited with code/.test(e)) return 'command';
  if (/401|403|unauthorized|authentication|login|token expired|invalid.*key/.test(e)) return 'auth';
  return 'other';
}

export function dayKey(ms: number): string {
  const d = new Date(ms);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function lastNDays(n: number, now = Date.now()): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i -= 1) out.push(dayKey(now - i * 86_400_000));
  return out;
}

export function describeSchedule(row: { schedule_kind: string; schedule_expr: string | null; schedule_tz: string | null; every_ms: number | null }): string {
  if (row.schedule_kind === 'cron' && row.schedule_expr) {
    return `${row.schedule_expr}${row.schedule_tz ? ` @ ${row.schedule_tz}` : ''}`;
  }
  if (row.schedule_kind === 'every' && row.every_ms) {
    const h = row.every_ms / 3_600_000;
    return h >= 1 ? `每 ${h % 1 === 0 ? h : h.toFixed(1)} 小时` : `每 ${Math.round(row.every_ms / 60_000)} 分钟`;
  }
  return row.schedule_kind;
}

function parseFallbacks(json: string | null): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

const bareModel = (m: string | null | undefined) => String(m || '').split('/').pop() || '';

// ---------------------------------------------------------------- DB reads (read-only, explicit columns)

interface JobRow {
  job_id: string;
  name: string;
  enabled: number;
  agent_id: string | null;
  schedule_kind: string;
  schedule_expr: string | null;
  schedule_tz: string | null;
  every_ms: number | null;
  payload_kind: string | null;
  payload_model: string | null;
  payload_fallbacks_json: string | null;
  next_run_at_ms: number | null;
  running_at_ms: number | null;
  last_run_at_ms: number | null;
  last_run_status: string | null;
  consecutive_errors: number | null;
}

interface RunRow {
  job_id: string;
  ts: number;
  status: string;
  run_at_ms: number | null;
  duration_ms: number | null;
  model: string | null;
  provider: string | null;
  total_tokens: number | null;
  error: string | null;
}

export function openReadOnly(dbPath: string): Database.Database {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  db.pragma('query_only = ON');
  return db;
}

export function readJobs(db: Database.Database): JobRow[] {
  return db
    .prepare(
      `SELECT job_id, name, enabled, agent_id, schedule_kind, schedule_expr, schedule_tz, every_ms,
              payload_kind, payload_model, payload_fallbacks_json, next_run_at_ms, running_at_ms,
              last_run_at_ms, last_run_status, consecutive_errors
         FROM cron_jobs ORDER BY sort_order, name`,
    )
    .all() as JobRow[];
}

export function readRuns(db: Database.Database, sinceMs: number): RunRow[] {
  return db
    .prepare(
      `SELECT job_id, ts, status, run_at_ms, duration_ms, model, provider, total_tokens, substr(error, 1, 400) AS error
         FROM cron_run_logs WHERE ts >= ? ORDER BY ts DESC`,
    )
    .all(sinceMs) as RunRow[];
}

export function runBounds(db: Database.Database): { n: number; mn: number | null; mx: number | null } {
  return db.prepare('SELECT COUNT(*) AS n, MIN(ts) AS mn, MAX(ts) AS mx FROM cron_run_logs').get() as { n: number; mn: number | null; mx: number | null };
}

// ---------------------------------------------------------------- aggregation (pure)

export function buildOverviewFromRows(
  jobRows: JobRow[],
  runRows: RunRow[],
  opts: { now?: number; days?: number } = {},
): Pick<OpenclawOverview, 'days' | 'agents' | 'jobs' | 'failures' | 'failureReasons' | 'models' | 'upcoming'> {
  const now = opts.now ?? Date.now();
  const nDays = opts.days ?? 14;
  const days = lastNDays(nDays, now);
  const since7 = now - 7 * 86_400_000;
  const byJob = new Map<string, RunRow[]>();
  for (const r of runRows) {
    const arr = byJob.get(r.job_id) ?? [];
    arr.push(r);
    byJob.set(r.job_id, arr);
  }
  const jobName = new Map(jobRows.map((j) => [j.job_id, j.name] as const));
  const jobModel = new Map(jobRows.map((j) => [j.job_id, bareModel(j.payload_model)] as const));

  const jobs: JobSummary[] = jobRows.map((j) => {
    const runs = byJob.get(j.job_id) ?? [];
    const ok = runs.filter((r) => r.status === 'ok').length;
    const failed = runs.filter((r) => r.status === 'error').length;
    const durations = runs.map((r) => r.duration_ms).filter((d): d is number => typeof d === 'number' && d > 0);
    const cells = days.map((date) => {
      const inDay = runs.filter((r) => dayKey(r.run_at_ms ?? r.ts) === date);
      return {
        date,
        ok: inDay.filter((r) => r.status === 'ok').length,
        failed: inDay.filter((r) => r.status === 'error').length,
      };
    });
    return {
      id: j.job_id,
      name: j.name,
      agent: j.agent_id || 'main',
      enabled: j.enabled === 1,
      kind: j.payload_kind === 'command' ? 'script' : 'ai',
      schedule: describeSchedule(j),
      model: j.payload_model || null,
      fallbacks: parseFallbacks(j.payload_fallbacks_json),
      nextRunAt: j.next_run_at_ms,
      running: j.running_at_ms != null,
      lastRunAt: j.last_run_at_ms,
      lastStatus: j.last_run_status,
      consecutiveErrors: j.consecutive_errors ?? 0,
      runs: runs.length,
      ok,
      failed,
      successRate: ok + failed > 0 ? ok / (ok + failed) : null,
      avgDurationMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
      tokens: runs.reduce((a, r) => a + (r.total_tokens ?? 0), 0),
      cells,
    };
  });

  const agentIds = [...new Set(jobs.map((j) => j.agent))].sort();
  const agents: AgentSummary[] = agentIds.map((id) => {
    const mine = jobs.filter((j) => j.agent === id);
    const ids = new Set(mine.map((j) => j.id));
    const runs7 = runRows.filter((r) => ids.has(r.job_id) && r.ts >= since7);
    const ok = runs7.filter((r) => r.status === 'ok').length;
    const failed = runs7.filter((r) => r.status === 'error').length;
    const durs = runs7.map((r) => r.duration_ms).filter((d): d is number => typeof d === 'number' && d > 0);
    return {
      id,
      jobsTotal: mine.length,
      jobsEnabled: mine.filter((j) => j.enabled).length,
      runs7d: runs7.length,
      failed7d: failed,
      successRate7d: ok + failed > 0 ? ok / (ok + failed) : null,
      avgDurationMs7d: durs.length ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length) : null,
      tokens7d: runs7.reduce((a, r) => a + (r.total_tokens ?? 0), 0),
      lastRunAt: mine.reduce<number | null>((m, j) => (j.lastRunAt != null && (m == null || j.lastRunAt > m) ? j.lastRunAt : m), null),
    };
  });

  const failureRuns = runRows.filter((r) => r.status === 'error');
  const failures: FailureItem[] = failureRuns.slice(0, 30).map((r) => ({
    at: r.run_at_ms ?? r.ts,
    jobId: r.job_id,
    jobName: jobName.get(r.job_id) ?? r.job_id.slice(0, 8),
    reason: classifyFailure(r.error),
    message: redactText(String(r.error || '(无错误详情)').replace(/\s+/g, ' '), 200),
    durationMs: r.duration_ms,
    model: r.model,
  }));
  const reasonCount = new Map<FailureReason, number>();
  for (const r of failureRuns) {
    const k = classifyFailure(r.error);
    reasonCount.set(k, (reasonCount.get(k) ?? 0) + 1);
  }
  const failureReasons = [...reasonCount.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);

  const modelAgg = new Map<string, { provider: string; model: string; runs: number; ok: number; failed: number; tokens: number; fallbackRuns: number }>();
  for (const r of runRows) {
    if (!r.model) continue;
    const key = `${r.provider || '?'}/${r.model}`;
    const cur = modelAgg.get(key) ?? { provider: r.provider || '?', model: r.model, runs: 0, ok: 0, failed: 0, tokens: 0, fallbackRuns: 0 };
    cur.runs += 1;
    if (r.status === 'ok') cur.ok += 1;
    if (r.status === 'error') cur.failed += 1;
    cur.tokens += r.total_tokens ?? 0;
    const configured = jobModel.get(r.job_id);
    if (configured && configured !== r.model) cur.fallbackRuns += 1;
    modelAgg.set(key, cur);
  }
  const models = [...modelAgg.values()].sort((a, b) => b.runs - a.runs);

  const upcoming = jobs
    .filter((j) => j.enabled && j.nextRunAt != null)
    .sort((a, b) => (a.nextRunAt as number) - (b.nextRunAt as number))
    .slice(0, 10)
    .map((j) => ({ jobId: j.id, name: j.name, agent: j.agent, at: j.nextRunAt as number }));

  return { days, agents, jobs, failures, failureReasons, models, upcoming };
}

// ---------------------------------------------------------------- publishing activity (pure)

/** 常见发布平台的规范名：命中任务名里的别名时归一成这里的中文名。 */
const KNOWN_PLATFORMS: Array<{ platform: string; re: RegExp }> = [
  { platform: '公众号', re: /公众号/ },
  { platform: '私域社群', re: /知识星球|星球|私域|社群/ },
  { platform: '知乎', re: /知乎/ },
  { platform: 'B站', re: /B站|bilibili/i },
  { platform: '今日头条', re: /今日头条|头条号/ },
  { platform: '小红书', re: /小红书|XHS/i },
];
const KNOWN_ORDER = KNOWN_PLATFORMS.map((p) => p.platform);
const NOT_PUBLISHING = /选题|扫描|雷达|推进器|诊断|追踪|监控|巡检/;
/** 「→目标平台发布/投稿」中的目标段，例如 「→知乎发布」「→社群+自建站自动发布」。 */
const PUBLISH_TARGET = /(?:→|->)\s*([^→\-]+?)(?:发布|投稿)/g;

function canonicalPlatform(segment: string): string {
  const cleaned = segment.replace(/(自动|视频|图文|文章|截图)+$/, '').trim();
  const known = KNOWN_PLATFORMS.find((p) => p.re.test(cleaned));
  return known ? known.platform : cleaned;
}

export function platformsOfJob(name: string): string[] {
  if (NOT_PUBLISHING.test(name)) return [];
  const found = new Set<string>();
  for (const m of name.matchAll(PUBLISH_TARGET)) {
    for (const seg of m[1].split(/[+，、＋]/)) {
      const p = canonicalPlatform(seg);
      if (p) found.add(p);
    }
  }
  // 兜底：没有「→…发布」结构时，仍按已知平台别名识别（例如名字直接写「知乎专栏日更」）
  if (found.size === 0) for (const p of KNOWN_PLATFORMS) if (p.re.test(name)) found.add(p.platform);
  return [...found].sort((a, b) => (KNOWN_ORDER.indexOf(a) + 1 || 99) - (KNOWN_ORDER.indexOf(b) + 1 || 99));
}

export function buildPublishActivity(
  jobRows: Array<Pick<JobRow, 'job_id' | 'name' | 'enabled'>>,
  runRows: Array<Pick<RunRow, 'job_id' | 'ts' | 'status' | 'run_at_ms'>>,
  opts: { now?: number; days?: number } = {},
): PublishPlatformActivity[] {
  const now = opts.now ?? Date.now();
  const days = lastNDays(opts.days ?? 14, now);
  const map = new Map<string, { jobs: Array<Pick<JobRow, 'job_id' | 'name' | 'enabled'>> }>();
  for (const j of jobRows) {
    for (const platform of platformsOfJob(j.name)) {
      const cur = map.get(platform) ?? { jobs: [] };
      cur.jobs.push(j);
      map.set(platform, cur);
    }
  }
  const ordered = [...map.keys()].sort((a, b) => (KNOWN_ORDER.indexOf(a) + 1 || 99) - (KNOWN_ORDER.indexOf(b) + 1 || 99));
  const out: PublishPlatformActivity[] = [];
  for (const platform of ordered) {
    const entry = map.get(platform)!;
    const ids = new Set(entry.jobs.map((j) => j.job_id));
    const runs = runRows.filter((r) => ids.has(r.job_id));
    const cells = days.map((date) => {
      const inDay = runs.filter((r) => dayKey(r.run_at_ms ?? r.ts) === date);
      return { date, ok: inDay.filter((r) => r.status === 'ok').length, failed: inDay.filter((r) => r.status === 'error').length };
    });
    let streak = 0;
    for (let i = cells.length - 1; i >= 0; i -= 1) {
      if (cells[i].ok > 0) streak += 1;
      else if (i === cells.length - 1) continue; // today may not have run yet
      else break;
    }
    const okRuns = runs.filter((r) => r.status === 'ok');
    out.push({
      platform,
      jobs: entry.jobs.map((j) => j.name),
      enabledJobs: entry.jobs.filter((j) => j.enabled === 1).length,
      cells,
      okTotal: okRuns.length,
      failedTotal: runs.filter((r) => r.status === 'error').length,
      lastOkAt: okRuns.reduce<number | null>((m, r) => { const t = r.run_at_ms ?? r.ts; return m == null || t > m ? t : m; }, null),
      streakDays: streak,
    });
  }
  return out;
}

// ---------------------------------------------------------------- host + service probes

function run(cmd: string, args: string[], timeoutMs = 4000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });
}

async function probeHttp(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    await fetch(url, { signal: ctl.signal });
    clearTimeout(t);
    return true;
  } catch {
    return false;
  }
}

async function chromePages(base: string): Promise<{ up: boolean; pages: number | null }> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1500);
    const res = await fetch(`${base}/json/list`, { signal: ctl.signal });
    clearTimeout(t);
    const list = (await res.json()) as Array<{ type?: string }>;
    return { up: true, pages: list.filter((x) => x.type === 'page').length };
  } catch {
    return { up: false, pages: null };
  }
}

export function parseVmStat(out: string, totalBytes: number): number | null {
  const ps = Number(/page size of (\d+) bytes/.exec(out)?.[1] ?? 0);
  if (!ps) return null;
  const pages = (name: string) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(out)?.[1] ?? 0);
  const free = (pages('Pages free') + pages('Pages inactive') + pages('Pages speculative')) * ps;
  return Math.min(free, totalBytes);
}

export function groupOpenclawMemory(psOut: string): Array<{ label: string; processes: number; rssMb: number }> {
  const procs = new Map<number, { ppid: number; rssKb: number; cmd: string }>();
  for (const line of psOut.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) procs.set(Number(m[1]), { ppid: Number(m[2]), rssKb: Number(m[3]), cmd: m[4] });
  }
  const isChrome = (c: string) => c.includes('Google Chrome');
  const rootOf = (pid: number): number => {
    let cur = pid;
    for (let i = 0; i < 20; i += 1) {
      const p = procs.get(cur);
      const parent = p && procs.get(p.ppid);
      if (!p || !parent || !isChrome(parent.cmd)) break;
      cur = p.ppid;
    }
    return cur;
  };
  const groups = new Map<string, { processes: number; rssKb: number }>();
  const add = (label: string, rssKb: number) => {
    const g = groups.get(label) ?? { processes: 0, rssKb: 0 };
    g.processes += 1;
    g.rssKb += rssKb;
    groups.set(label, g);
  };
  for (const [pid, p] of procs) {
    if (isChrome(p.cmd)) {
      const root = procs.get(rootOf(pid));
      const rc = root?.cmd ?? '';
      const port = /--remote-debugging-port=(\d+)/.exec(rc)?.[1];
      if (port === '9222') add('Chrome 9222（发布脚本）', p.rssKb);
      else if (port === '18800') add('Chrome 18800（openclaw 托管）', p.rssKb);
    } else if (/openclaw\/dist\/index\.js/.test(p.cmd) && /gateway/.test(p.cmd)) {
      add('OpenClaw 网关', p.rssKb);
    }
  }
  return [...groups.entries()]
    .map(([label, g]) => ({ label, processes: g.processes, rssMb: Math.round(g.rssKb / 1024) }))
    .sort((a, b) => b.rssMb - a.rssMb);
}

async function readHost(): Promise<HostHealth> {
  const total = totalmem();
  const [vm, swap, ps] = await Promise.all([
    run('/usr/bin/vm_stat', []),
    run('/usr/sbin/sysctl', ['-n', 'vm.swapusage']),
    run('/bin/ps', ['-axo', 'pid=,ppid=,rss=,command=']),
  ]);
  let diskTotal: number | null = null;
  let diskFree: number | null = null;
  try {
    const s = statfsSync('/System/Volumes/Data');
    diskTotal = (s.blocks * s.bsize) / 1e9;
    diskFree = (s.bavail * s.bsize) / 1e9;
  } catch {
    try {
      const s = statfsSync('/');
      diskTotal = (s.blocks * s.bsize) / 1e9;
      diskFree = (s.bavail * s.bsize) / 1e9;
    } catch {
      /* ignore */
    }
  }
  const swapUsedMb = Number(/used = ([\d.]+)M/.exec(swap)?.[1] ?? NaN);
  const avail = parseVmStat(vm, total);
  const l = loadavg();
  return {
    loadAvg: [l[0], l[1], l[2]],
    cpuCount: cpus().length,
    uptimeHours: Math.round((uptime() / 3600) * 10) / 10,
    diskTotalGb: diskTotal != null ? Math.round(diskTotal) : null,
    diskFreeGb: diskFree != null ? Math.round(diskFree * 10) / 10 : null,
    memTotalGb: Math.round(total / 1e9),
    memAvailableGb: avail != null ? Math.round((avail / 1e9) * 10) / 10 : null,
    swapUsedGb: Number.isFinite(swapUsedMb) ? Math.round((swapUsedMb / 1024) * 10) / 10 : null,
    openclawMemoryMb: groupOpenclawMemory(ps),
  };
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

function readLoginCheck(path: string, now: number): OpenclawOverview['loginCheck'] {
  const j = readJson<{ checkedAt?: string; results?: Array<{ id: string; name: string; state: string; detail: string }> }>(path);
  if (!j?.checkedAt || !Array.isArray(j.results)) return null;
  return {
    checkedAt: j.checkedAt,
    ageHours: Math.round(((now - Date.parse(j.checkedAt)) / 3_600_000) * 10) / 10,
    results: j.results.map((r) => ({ id: r.id, name: r.name, state: r.state, detail: redactText(String(r.detail || ''), 120) })),
  };
}

function readBackup(dir: string, now: number): OpenclawOverview['backup'] {
  const s = readJson<{ ok?: boolean; time?: string; snapshot?: string | null; message?: string; warnings?: string[] }>(join(dir, 'status.json'));
  if (!s?.time) return null;
  let snapshots = 0;
  try {
    snapshots = existsSync(dir) ? readdirSync(dir).filter((n) => /^\d{4}-\d{2}-\d{2}_\d{6}$/.test(n)).length : 0;
  } catch {
    /* ignore */
  }
  return {
    ok: Boolean(s.ok),
    time: s.time,
    ageHours: Math.round(((now - Date.parse(s.time)) / 3_600_000) * 10) / 10,
    snapshot: s.snapshot ?? null,
    message: redactText(String(s.message || ''), 200),
    warnings: (s.warnings || []).map((w) => redactText(String(w), 160)),
    snapshots,
  };
}

// ---------------------------------------------------------------- service

export class OpenclawConsoleService {
  private cache: { at: number; days: number; value: OpenclawOverview } | null = null;

  constructor(private readonly config: OpenclawConfig = defaultOpenclawConfig(), private readonly cacheMs = 20_000) {}

  async getOverview(days = 14): Promise<OpenclawOverview> {
    const nDays = Math.min(Math.max(Math.floor(days) || 14, 1), 60);
    const now = Date.now();
    if (this.cache && this.cache.days === nDays && now - this.cache.at < this.cacheMs) return this.cache.value;

    const [host, gateway, c9222, c18800] = await Promise.all([
      readHost(),
      probeHttp(this.config.gatewayUrl),
      chromePages(this.config.chrome9222Url),
      chromePages(this.config.chrome18800Url),
    ]);

    let publishActivity: PublishPlatformActivity[] = [];
    let core: ReturnType<typeof buildOverviewFromRows> = { days: lastNDays(nDays, now), agents: [], jobs: [], failures: [], failureReasons: [], models: [], upcoming: [] };
    let dataSource: OpenclawOverview['dataSource'] = { available: false, runsFrom: null, runsTo: null, runsCount: 0 };
    if (!existsSync(this.config.dbPath)) {
      dataSource = { ...dataSource, error: 'OpenClaw 数据库不存在（检查 OPENCLAW_HOME / OPENCLAW_DB_PATH）' };
    } else {
      let db: Database.Database | null = null;
      try {
        db = openReadOnly(this.config.dbPath);
        const jobRows = readJobs(db);
        const runRows = readRuns(db, now - nDays * 86_400_000);
        const b = runBounds(db);
        core = buildOverviewFromRows(jobRows, runRows, { now, days: nDays });
        publishActivity = buildPublishActivity(jobRows, runRows, { now, days: nDays });
        dataSource = {
          available: true,
          runsFrom: b.mn != null ? new Date(b.mn).toISOString() : null,
          runsTo: b.mx != null ? new Date(b.mx).toISOString() : null,
          runsCount: b.n,
        };
      } catch (e) {
        dataSource = { ...dataSource, error: redactText(`读取 OpenClaw 数据库失败：${(e as Error).message}`, 200) };
      } finally {
        db?.close();
      }
    }

    const value: OpenclawOverview = {
      generatedAt: new Date(now).toISOString(),
      ...core,
      publishActivity,
      dataSource,
      host,
      services: { gateway: { up: gateway }, chrome9222: c9222, chrome18800: c18800 },
      loginCheck: readLoginCheck(this.config.loginCheckPath, now),
      backup: readBackup(this.config.backupDir, now),
    };
    this.cache = { at: now, days: nDays, value };
    return value;
  }
}
