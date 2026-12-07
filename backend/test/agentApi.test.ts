import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentApiError, AgentApiService, DUPLICATE_WINDOW_MS, RateLimiter, checkAgentAuth } from '../src/services/agentApi';
import { CheckinService } from '../src/services/checkin';
import { WorkLogError, WorkLogService, WorkLogStore, localDateKey } from '../src/services/workLog';

const DAY = 86_400_000;
const now = new Date(2026, 9, 28, 12).getTime(); // Wednesday
const today = localDateKey(now);

describe('checkAgentAuth', () => {
  it('requires a configured token, a matching bearer token and no browser Origin', () => {
    expect(checkAgentAuth({ authorization: 'Bearer x', origin: undefined }, null)).toMatchObject({ ok: false, status: 503 });
    expect(checkAgentAuth({ authorization: undefined, origin: undefined }, 'secret')).toMatchObject({ ok: false, status: 401 });
    expect(checkAgentAuth({ authorization: 'Bearer wrong!', origin: undefined }, 'secret')).toMatchObject({ ok: false, status: 401 });
    expect(checkAgentAuth({ authorization: 'Bearer secre', origin: undefined }, 'secret')).toMatchObject({ ok: false, status: 401 });
    expect(checkAgentAuth({ authorization: 'secret', origin: undefined }, 'secret')).toMatchObject({ ok: false, status: 401 });
    expect(checkAgentAuth({ authorization: 'Bearer secret', origin: 'http://127.0.0.1:3456' }, 'secret')).toMatchObject({ ok: false, status: 403, code: 'BROWSER_NOT_ALLOWED' });
    expect(checkAgentAuth({ authorization: 'Bearer secret', origin: undefined }, 'secret')).toEqual({ ok: true });
  });
});

describe('RateLimiter', () => {
  it('allows `max` hits per window', () => {
    const r = new RateLimiter(3, 1000);
    expect([r.allow(0), r.allow(1), r.allow(2), r.allow(3)]).toEqual([true, true, true, false]);
    expect(r.allow(1500)).toBe(true);
  });
});

describe('AgentApiService', () => {
  let dir: string;
  let store: WorkLogStore;
  let work: WorkLogService;
  let checkin: CheckinService;
  let api: AgentApiService;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'agent-'));
    store = new WorkLogStore(join(dir, 'w.sqlite'));
    work = new WorkLogService(store);
    checkin = new CheckinService(work);
    api = new AgentApiService(work, checkin);
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('describes the valid lines, types and check-in items', () => {
    const o = api.options(now);
    expect(o.today).toBe(today);
    expect(o.lines.map((l) => l.id)).toEqual(['content', 'xhs', 'demo', 'infra', 'agent', 'other']);
    expect(o.types.map((t) => t.id)).toEqual(['产品研发', '内容运营', 'Growth流量增长', 'AI自动化', '平台运维', '商业化变现', '客户咨询服务', '经营管理', '学习研究']);
    expect(o.checkinItems.map((i) => i.id)).toContain('wechat-publish');
  });

  it('logs work as source "agent", defaults the date to today and reports totals', () => {
    const r = api.addWork({ line: 'xhs', type: '产品研发', hours: 3, note: '示例产品安全加固' }, now);
    expect(r).toMatchObject({ ok: true, duplicate: false, dayHours: 3, weekHours: 3 });
    expect(r.entry).toMatchObject({ date: today, line: 'xhs', type: '产品研发', hours: 3, source: 'agent' });
    const second = api.addWork({ line: 'infra', type: 'AI自动化', hours: 1.5, note: '修复发帖', date: localDateKey(now - DAY) }, now);
    expect(second).toMatchObject({ dayHours: 1.5, weekHours: 4.5 });
    const s = api.summary(undefined, now);
    expect(s).toMatchObject({ date: today, dayHours: 3, week: { hours: 4.5, byLine: { xhs: 3, infra: 1.5 } } });
    expect(s.entries).toHaveLength(1);
    expect(s.checkin).toMatchObject({ done: 0, total: 4 });
  });

  it('absorbs retries: same idempotency key or an identical entry within two minutes', () => {
    const a = api.addWork({ line: 'xhs', type: '产品研发', hours: 2, note: 'x', idempotencyKey: 'chat-1' }, now);
    const b = api.addWork({ line: 'xhs', type: '产品研发', hours: 5, note: 'different', idempotencyKey: 'chat-1' }, now);
    expect(b).toMatchObject({ duplicate: true, dayHours: 2 });
    expect(b.entry.id).toBe(a.entry.id);
    const c = api.addWork({ line: 'xhs', type: 'Growth流量增长', hours: 1, note: '发帖' }, Date.now());
    const d = api.addWork({ line: 'xhs', type: 'Growth流量增长', hours: 1, note: '发帖' }, Date.now());
    expect(d.duplicate).toBe(true);
    expect(d.entry.id).toBe(c.entry.id);
    const later = api.addWork({ line: 'xhs', type: 'Growth流量增长', hours: 1, note: '发帖' }, Date.now() + DUPLICATE_WINDOW_MS + 5_000);
    expect(later.duplicate).toBe(false);
  });

  it('rejects invalid work entries with the usual validation errors', () => {
    const code = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return (e as WorkLogError).code; } };
    expect(code(() => api.addWork({ line: 'nope', type: '产品研发', hours: 1 }, now))).toBe('BAD_LINE');
    expect(code(() => api.addWork({ line: 'xhs', type: '产品研发', hours: 0 }, now))).toBe('BAD_HOURS');
    expect(code(() => api.addWork({ line: 'xhs', type: '产品研发', hours: '很多' }, now))).toBe('BAD_HOURS');
    expect(code(() => api.addWork({ line: 'xhs', type: '产品研发', hours: 1, date: localDateKey(now + 3 * DAY) }, now))).toBe('FUTURE_DATE');
  });

  it('can undo only entries the agent created', () => {
    const mine = api.addWork({ line: 'xhs', type: '产品研发', hours: 1, note: 'a' }, now).entry;
    const manual = work.add({ date: today, line: 'xhs', type: '产品研发', hours: 4, note: '手动' }, now);
    const err = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return (e as AgentApiError).code; } };
    expect(err(() => api.undoWork(manual.id, now))).toBe('NOT_AGENT_ENTRY');
    expect(err(() => api.undoWork(9999, now))).toBe('NOT_FOUND');
    expect(err(() => api.undoWork('abc', now))).toBe('BAD_ID');
    const r = api.undoWork(mine.id, now);
    expect(r).toMatchObject({ ok: true, dayHours: 4 });
    expect(work.overview(60, now).entries.map((e) => e.id)).toEqual([manual.id]);
  });

  it('ticks the daily check-in (and its work-log entry) through the same rules as the UI', () => {
    const r = api.setCheckin({ itemId: 'wechat-publish', checked: true }, now);
    expect(r).toMatchObject({ ok: true, done: 1, total: 4, recordedMinutes: 30 });
    expect(work.overview(60, now).entries[0]).toMatchObject({ source: 'checkin', hours: 0.5 });
    expect(api.setCheckin({ itemId: 'wechat-publish', checked: 'false' }, now)).toMatchObject({ done: 0 });
    expect(work.overview(60, now).entries).toHaveLength(0);
  });

  it('migrates an old work_log table (no source column) without losing rows', () => {
    store.close();
    const Database = require('better-sqlite3');
    const path = join(dir, 'old.sqlite');
    const old = new Database(path);
    old.exec("CREATE TABLE work_log (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, line TEXT NOT NULL, type TEXT NOT NULL, hours REAL NOT NULL, note TEXT NOT NULL DEFAULT '', outcome TEXT, created_at TEXT NOT NULL)");
    old.prepare("INSERT INTO work_log (date, line, type, hours, note, created_at) VALUES ('2026-10-28','xhs','Build',4,'旧记录','2026-10-28T00:00:00Z')").run();
    old.close();
    store = new WorkLogStore(path);
    expect(store.list('2026-10-01')).toEqual([expect.objectContaining({ note: '旧记录', hours: 4, source: 'ui', type: '产品研发' })]);
  });
});
