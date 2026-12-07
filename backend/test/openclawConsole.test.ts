import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OpenclawConsoleService,
  buildOverviewFromRows,
  classifyFailure,
  dayKey,
  describeSchedule,
  groupOpenclawMemory,
  lastNDays,
  parseVmStat,
} from '../src/plugins/openclaw/openclawConsole';

const DAY = 86_400_000;

describe('openclaw console helpers', () => {
  it('classifies failure reasons', () => {
    expect(classifyFailure('FallbackSummaryError: minimax: overloaded_error: server is busy')).toBe('overloaded');
    expect(classifyFailure('deepseek: 402 Insufficient Balance (billing)')).toBe('billing');
    expect(classifyFailure('Timed out after 300s')).toBe('timeout');
    expect(classifyFailure('command exited with code 1')).toBe('command');
    expect(classifyFailure('401 unauthorized')).toBe('auth');
    expect(classifyFailure('something odd')).toBe('other');
    expect(classifyFailure(null)).toBe('other');
  });

  it('builds a contiguous day window', () => {
    const now = new Date(2026, 9, 27, 12).getTime();
    const days = lastNDays(3, now);
    expect(days).toEqual(['2026-10-25', '2026-10-26', '2026-10-27']);
    expect(dayKey(now)).toBe('2026-10-27');
  });

  it('describes schedules', () => {
    expect(describeSchedule({ schedule_kind: 'cron', schedule_expr: '0 8 * * *', schedule_tz: 'Asia/Shanghai', every_ms: null })).toBe('0 8 * * * @ Asia/Shanghai');
    expect(describeSchedule({ schedule_kind: 'every', schedule_expr: null, schedule_tz: null, every_ms: 3 * 86_400_000 })).toBe('每 72 小时');
    expect(describeSchedule({ schedule_kind: 'every', schedule_expr: null, schedule_tz: null, every_ms: 600_000 })).toBe('每 10 分钟');
  });

  it('parses vm_stat and groups openclaw memory', () => {
    const vm = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:    1000.\nPages inactive: 2000.\nPages speculative: 500.\n';
    expect(parseVmStat(vm, 1e12)).toBe(3500 * 16384);
    const ps = [
      '100 1 2048 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --remote-debugging-port=9222 --user-data-dir=/x',
      '101 100 4096 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper --type=renderer',
      '200 1 1024 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '300 1 8192 /opt/homebrew/opt/node/bin/node /opt/homebrew/lib/node_modules/openclaw/dist/index.js gateway --port 18789',
    ].join('\n');
    const g = groupOpenclawMemory(ps);
    expect(g.find((x) => x.label.includes('9222'))).toMatchObject({ processes: 2, rssMb: 6 });
    expect(g.find((x) => x.label.includes('网关'))).toMatchObject({ processes: 1, rssMb: 8 });
    expect(g.some((x) => x.label.includes('18800'))).toBe(false);
  });
});

describe('buildOverviewFromRows', () => {
  const now = new Date(2026, 9, 27, 12).getTime();
  const job = (id: string, name: string, agent: string, enabled = 1, model: string | null = 'minimax/MiniMax-M3') => ({
    job_id: id, name, enabled, agent_id: agent, schedule_kind: 'cron', schedule_expr: '0 8 * * *', schedule_tz: 'Asia/Shanghai', every_ms: null,
    payload_kind: 'agentTurn', payload_model: model, payload_fallbacks_json: '["stepfun/step-3.7-flash"]',
    next_run_at_ms: now + 3_600_000, running_at_ms: null, last_run_at_ms: now - DAY, last_run_status: 'ok', consecutive_errors: 0,
  });
  const run = (job_id: string, daysAgo: number, status: string, extra: Partial<{ error: string; model: string; provider: string; duration_ms: number; total_tokens: number }> = {}) => ({
    job_id, ts: now - daysAgo * DAY, status, run_at_ms: now - daysAgo * DAY, duration_ms: extra.duration_ms ?? 60_000,
    model: extra.model ?? 'MiniMax-M3', provider: extra.provider ?? 'minimax', total_tokens: extra.total_tokens ?? 1000, error: extra.error ?? null,
  });

  it('aggregates per job, agent, failures and models', () => {
    const jobs = [job('a', 'Daily A', 'ops'), job('b', 'Daily B', 'life', 0)];
    const runs = [
      run('a', 0.2, 'ok'),
      run('a', 1.2, 'error', { error: 'overloaded_error: server is busy', duration_ms: 20_000 }),
      run('a', 2.2, 'ok', { model: 'step-3.7-flash', provider: 'stepfun', total_tokens: 500 }),
      run('a', 9, 'error', { error: 'command exited with code 1' }),
      run('b', 0.5, 'ok'),
    ];
    const o = buildOverviewFromRows(jobs as never, runs as never, { now, days: 14 });
    expect(o.days).toHaveLength(14);
    const a = o.jobs.find((j) => j.id === 'a')!;
    expect(a).toMatchObject({ runs: 4, ok: 2, failed: 2, kind: 'ai', enabled: true });
    expect(a.successRate).toBeCloseTo(0.5);
    expect(a.cells).toHaveLength(14);
    expect(a.cells[13]).toMatchObject({ date: '2026-10-27', ok: 1, failed: 0 });
    const k = o.agents.find((x) => x.id === 'ops')!;
    expect(k).toMatchObject({ jobsTotal: 1, jobsEnabled: 1, runs7d: 3, failed7d: 1 });
    expect(o.failures[0].reason).toBe('overloaded');
    expect(o.failureReasons.map((r) => r.reason).sort()).toEqual(['command', 'overloaded']);
    const step = o.models.find((m) => m.model === 'step-3.7-flash')!;
    expect(step.fallbackRuns).toBe(1);
    expect(o.upcoming.map((u) => u.jobId)).toEqual(['a']);
  });
});

describe('OpenclawConsoleService (read-only DB)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'oc-console-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function seed(dbPath: string, now: number) {
    const db = new Database(dbPath);
    db.exec(`CREATE TABLE cron_jobs (job_id TEXT, name TEXT, enabled INTEGER, agent_id TEXT, schedule_kind TEXT, schedule_expr TEXT, schedule_tz TEXT, every_ms INTEGER,
      payload_kind TEXT, payload_model TEXT, payload_fallbacks_json TEXT, payload_message TEXT, job_json TEXT, next_run_at_ms INTEGER, running_at_ms INTEGER,
      last_run_at_ms INTEGER, last_run_status TEXT, consecutive_errors INTEGER, sort_order INTEGER);
      CREATE TABLE cron_run_logs (job_id TEXT, ts INTEGER, status TEXT, error TEXT, summary TEXT, entry_json TEXT, run_at_ms INTEGER, duration_ms INTEGER, model TEXT, provider TEXT, total_tokens INTEGER);`);
    db.prepare(`INSERT INTO cron_jobs VALUES ('j1','Job 1',1,'ops','cron','0 8 * * *','Asia/Shanghai',NULL,'agentTurn','minimax/MiniMax-M3','[]','SECRET-PROMPT sk-abcdefghijklmnop','{"k":"SECRET-JSON"}',?,NULL,?, 'ok',0,1)`).run(now + 1000, now - 1000);
    db.prepare(`INSERT INTO cron_run_logs VALUES ('j1',?, 'error', 'FAILED sk-abcdefghijklmnop at /Users/example/secret/file.txt overloaded', 'SECRET-SUMMARY', 'SECRET-ENTRY', ?, 5000,'MiniMax-M3','minimax',10)`).run(now - 500, now - 500);
    db.close();
  }

  it('returns aggregates without prompts/outputs and redacts errors', async () => {
    const now = Date.now();
    const dbPath = join(dir, 'openclaw.sqlite');
    seed(dbPath, now);
    mkdirSync(join(dir, 'backups'));
    writeFileSync(join(dir, 'backups', 'status.json'), JSON.stringify({ ok: true, time: new Date(now - 3_600_000).toISOString(), snapshot: '2026-10-27_040000', message: 'OK', warnings: [] }));
    mkdirSync(join(dir, 'backups', '2026-10-27_040000'));
    writeFileSync(join(dir, 'login.json'), JSON.stringify({ checkedAt: new Date(now - 7_200_000).toISOString(), results: [{ id: 'k8s', name: 'k8s', state: 'logged_out', detail: 'nav shows login' }] }));

    const service = new OpenclawConsoleService({
      home: dir, dbPath, backupDir: join(dir, 'backups'), loginCheckPath: join(dir, 'login.json'),
      gatewayUrl: 'http://127.0.0.1:1/', chrome9222Url: 'http://127.0.0.1:1', chrome18800Url: 'http://127.0.0.1:1',
    }, 0);
    const o = await service.getOverview(14);
    expect(o.dataSource.available).toBe(true);
    expect(o.jobs).toHaveLength(1);
    expect(o.failures).toHaveLength(1);
    const text = JSON.stringify(o);
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('sk-abcdefghijklmnop');
    expect(text).not.toContain('/Users/example/secret');
    expect(o.failures[0].reason).toBe('overloaded');
    expect(o.services.gateway.up).toBe(false);
    expect(o.services.chrome9222).toEqual({ up: false, pages: null });
    expect(o.backup).toMatchObject({ ok: true, snapshots: 1 });
    expect(o.loginCheck?.results[0].state).toBe('logged_out');
  });

  it('never writes to the DB and degrades gracefully when it is missing', async () => {
    const now = Date.now();
    const dbPath = join(dir, 'openclaw.sqlite');
    seed(dbPath, now);
    const ro = new Database(dbPath, { readonly: true });
    expect(() => ro.exec('DELETE FROM cron_jobs')).toThrow();
    ro.close();

    const missing = new OpenclawConsoleService({
      home: dir, dbPath: join(dir, 'nope.sqlite'), backupDir: join(dir, 'x'), loginCheckPath: join(dir, 'x.json'),
      gatewayUrl: 'http://127.0.0.1:1/', chrome9222Url: 'http://127.0.0.1:1', chrome18800Url: 'http://127.0.0.1:1',
    }, 0);
    const o = await missing.getOverview(7);
    expect(o.dataSource.available).toBe(false);
    expect(o.dataSource.error).toBeTruthy();
    expect(o.jobs).toEqual([]);
    expect(o.backup).toBeNull();
    expect(o.loginCheck).toBeNull();
  });
});
