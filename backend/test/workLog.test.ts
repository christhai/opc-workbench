import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CheckinService } from '../src/services/checkin';
import Database from 'better-sqlite3';
import { WORK_TYPES, WorkLogError, WorkLogService, WorkLogStore, localDateKey, normalizeType, validateWork } from '../src/services/workLog';

const DAY = 86_400_000;
const now = new Date(2026, 9, 27, 12).getTime();
const code = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return (e as WorkLogError).code; } };

describe('validateWork', () => {
  const ok = { date: '2026-10-27', line: 'demo', type: '产品研发', hours: 4, note: '  会员机制  ', outcome: '' };

  it('accepts a good entry and normalizes it', () => {
    expect(validateWork(ok, now)).toEqual({ date: '2026-10-27', line: 'demo', type: '产品研发', hours: 4, note: '会员机制', outcome: null });
    expect(validateWork({ ...ok, hours: '1.6', outcome: '上线会员页' }, now)).toMatchObject({ hours: 1.5, outcome: '上线会员页' });
    expect(validateWork({ ...ok, hours: 0.3 }, now).hours).toBe(0.25);
  });

  it('rejects bad input', () => {
    expect(code(() => validateWork({ ...ok, date: '27/10/2026' }, now))).toBe('BAD_DATE');
    expect(code(() => validateWork({ ...ok, date: '2026-12-31' }, now))).toBe('FUTURE_DATE');
    expect(code(() => validateWork({ ...ok, date: '2020-01-01' }, now))).toBe('OLD_DATE');
    expect(code(() => validateWork({ ...ok, line: 'nope' }, now))).toBe('BAD_LINE');
    expect(code(() => validateWork({ ...ok, type: 'nope' }, now))).toBe('BAD_TYPE');
    expect(code(() => validateWork({ ...ok, hours: 0 }, now))).toBe('BAD_HOURS');
    expect(code(() => validateWork({ ...ok, hours: 17 }, now))).toBe('BAD_HOURS');
    expect(code(() => validateWork({ ...ok, hours: 'abc' }, now))).toBe('BAD_HOURS');
    expect(code(() => validateWork({ ...ok, hours: '' }, now))).toBe('BAD_HOURS');
  });

  it('uses the same nine types as the Notion Sub-Catalog, and still understands the old English ones', () => {
    expect([...WORK_TYPES]).toEqual(['产品研发', '内容运营', 'Growth流量增长', 'AI自动化', '平台运维', '商业化变现', '客户咨询服务', '经营管理', '学习研究']);
    expect(['客户咨询服务', '经营管理', '学习研究'].map(normalizeType)).toEqual(['客户咨询服务', '经营管理', '学习研究']);
    expect(['Build', 'Content', 'Distribution', 'Growth', 'Operations', 'Automation', 'Analysis', 'build', ' AUTOMATION '].map(normalizeType)).toEqual([
      '产品研发', '内容运营', 'Growth流量增长', 'Growth流量增长', '平台运维', 'AI自动化', 'Growth流量增长', '产品研发', 'AI自动化',
    ]);
    expect(normalizeType('开发产品')).toBeNull();
    expect(validateWork({ ...ok, type: 'Operations' }, now).type).toBe('平台运维');
    expect(code(() => validateWork({ ...ok, type: '随便' }, now))).toBe('BAD_TYPE');
  });

  it('truncates long notes', () => {
    expect(validateWork({ ...ok, note: 'x'.repeat(500) }, now).note).toHaveLength(160);
  });
});

describe('WorkLogService', () => {
  let dir: string;
  let store: WorkLogStore;
  let svc: WorkLogService;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'worklog-'));
    store = new WorkLogStore(join(dir, 'w.sqlite'));
    svc = new WorkLogService(store);
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('stores, lists newest first within the window, and deletes', () => {
    const d = (n: number) => localDateKey(now - n * DAY);
    const a = svc.add({ date: d(0), line: 'demo', type: '产品研发', hours: 4, note: '会员机制' }, now);
    svc.add({ date: d(1), line: 'infra', type: 'AI自动化', hours: 2.5, note: '修复发帖' }, now);
    svc.add({ date: d(2), line: 'xhs', type: 'Growth流量增长', hours: 3, note: '发布小红书笔记', outcome: '发帖成功' }, now);
    svc.add({ date: d(100), line: 'content', type: '内容运营', hours: 1, note: '很久以前' }, now);
    const o = svc.overview(14, now);
    expect(o.today).toBe(d(0));
    expect(o.entries.map((e) => e.note)).toEqual(['会员机制', '修复发帖', '发布小红书笔记']);
    expect(o.entries[2].outcome).toBe('发帖成功');
    expect(svc.remove(a.id)).toBe(true);
    expect(svc.remove(a.id)).toBe(false);
    expect(svc.overview(14, now).entries).toHaveLength(2);
    expect(svc.overview(400, now).entries).toHaveLength(3);
  });

  it('clamps the window', () => {
    expect(svc.overview(1, now).since).toBe(localDateKey(now - 6 * DAY));
    expect(svc.overview(99999, now).since).toBe(localDateKey(now - 399 * DAY));
  });
});

describe('WorkLogService.update', () => {
  let dir: string;
  let store: WorkLogStore;
  let svc: WorkLogService;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'worklog-edit-'));
    store = new WorkLogStore(join(dir, 'w.sqlite'));
    svc = new WorkLogService(store);
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const d = (n: number) => localDateKey(now - n * DAY);
  const code = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return (e as WorkLogError).code; } };

  it('moves an entry to the right day and keeps everything else', () => {
    const e = svc.add({ date: d(0), line: 'demo', type: '产品研发', hours: 4, note: '添加会员系统', outcome: '上线会员页' }, now);
    const u = svc.update(e.id, { date: d(1) }, now);
    expect(u).toMatchObject({ id: e.id, date: d(1), line: 'demo', type: '产品研发', hours: 4, note: '添加会员系统', outcome: '上线会员页', source: 'ui', createdAt: e.createdAt });
    expect(svc.overview(14, now).entries.map((x) => [x.id, x.date])).toEqual([[e.id, d(1)]]);
  });

  it('edits hours, line, type, note and can clear the outcome', () => {
    const e = svc.add({ date: d(0), line: 'demo', type: '产品研发', hours: 4, note: 'a', outcome: 'b' }, now);
    const u = svc.update(e.id, { hours: '2.6', line: 'agent', type: '商业化变现', note: '  改了  ', outcome: '' }, now);
    expect(u).toMatchObject({ hours: 2.5, line: 'agent', type: '商业化变现', note: '改了', outcome: null });
  });

  it('keeps the source of agent entries (so the agent can still undo its own)', () => {
    const e = store.add({ date: d(0), line: 'infra', type: 'AI自动化', hours: 1, note: 'x', outcome: null }, { source: 'agent' });
    expect(svc.update(e.id, { hours: 2 }, now).source).toBe('agent');
  });

  it('validates like a new entry and reports unknown ids', () => {
    const e = svc.add({ date: d(0), line: 'demo', type: '产品研发', hours: 1, note: '' }, now);
    expect(code(() => svc.update(e.id, { date: d(-3) }, now))).toBe('FUTURE_DATE');
    expect(code(() => svc.update(e.id, { date: '2026/10/27' }, now))).toBe('BAD_DATE');
    expect(code(() => svc.update(e.id, { hours: 0 }, now))).toBe('BAD_HOURS');
    expect(code(() => svc.update(e.id, { line: 'nope' }, now))).toBe('BAD_LINE');
    expect(code(() => svc.update(9999, { hours: 1 }, now))).toBe('NOT_FOUND');
    expect(code(() => svc.update('abc', { hours: 1 }, now))).toBe('BAD_ID');
    expect(svc.overview(14, now).entries[0]).toMatchObject({ date: d(0), hours: 1 });
  });

  it('does not edit entries created by the daily check-in (they are managed on the check-in page)', () => {
    const checkin = new CheckinService(svc);
    checkin.setChecked({ date: d(0), itemId: 'xhs-note', checked: true }, now);
    const entry = svc.overview(14, now).entries.find((x) => x.source === 'checkin')!;
    expect(code(() => svc.update(entry.id, { hours: 3 }, now))).toBe('CHECKIN_LINKED');
    // legacy rows created before the `source` column existed are recognised through the check-in link
    store.database.prepare("UPDATE work_log SET source = 'ui' WHERE id = ?").run(entry.id);
    expect(code(() => svc.update(entry.id, { hours: 3 }, now))).toBe('CHECKIN_LINKED');
    expect(svc.overview(14, now).entries.find((x) => x.id === entry.id)!.hours).toBe(0.5);
    checkin.setChecked({ date: d(0), itemId: 'xhs-note', checked: false }, now);
    expect(svc.overview(14, now).entries).toHaveLength(0);
  });
});

describe('migration to the Sub-Catalog types', () => {
  it('rewrites old types in place (check-in rows always become 内容运营) and can run again', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wl-mig-'));
    const path = join(dir, 'w.sqlite');
    try {
      const db = new Database(path);
      db.exec("CREATE TABLE work_log (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, line TEXT NOT NULL, type TEXT NOT NULL, hours REAL NOT NULL, note TEXT NOT NULL DEFAULT '', outcome TEXT, created_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'ui', external_key TEXT)");
      const ins = db.prepare("INSERT INTO work_log (date, line, type, hours, note, created_at, source) VALUES ('2026-10-27', 'demo', ?, 1, ?, '2026-10-27T00:00:00Z', ?)");
      for (const [type, source] of [['Build', 'ui'], ['Automation', 'agent'], ['Distribution', 'ui'], ['Distribution', 'checkin'], ['Automation', 'checkin'], ['Operations', 'ui'], ['Analysis', 'agent'], ['产品研发', 'ui']]) ins.run(type, `${type}/${source}`, source);
      db.close();
      for (let i = 0; i < 2; i += 1) {
        const store = new WorkLogStore(path);
        expect(store.list('2026-10-01').map((e) => [e.note, e.type]).sort()).toEqual([
          ['Analysis/agent', 'Growth流量增长'], ['Automation/agent', 'AI自动化'], ['Automation/checkin', '内容运营'], ['Build/ui', '产品研发'],
          ['Distribution/checkin', '内容运营'], ['Distribution/ui', 'Growth流量增长'], ['Operations/ui', '平台运维'], ['产品研发/ui', '产品研发'],
        ]);
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('demo mode work log', () => {
  it('seeds ~90 days of fictional entries across >= 3 lines and the 9 work types, only in demo mode', () => {
    vi.stubEnv('WORKBENCH_DEMO_MODE', 'true');
    const dir = mkdtempSync(join(tmpdir(), 'worklog-demo-'));
    try {
      const svc = new WorkLogService(new WorkLogStore(join(dir, 'w.sqlite')));
      const o = svc.overview(90);
      expect(o.entries.length).toBeGreaterThan(50);
      const lines = new Set(o.entries.map((e) => e.line));
      expect([...lines].filter((l) => ['content', 'xhs', 'demo'].includes(l)).length).toBeGreaterThanOrEqual(3);
      for (const e of o.entries) expect(WORK_TYPES).toContain(e.type);
      expect(o.entries.every((e) => e.hours > 0 && e.hours <= 16)).toBe(true);
      // 幂等：再读一次不会翻倍
      expect(svc.overview(90).entries).toHaveLength(o.entries.length);
      // 确定性：同 seed 同输出
      const a = new WorkLogService(new WorkLogStore(join(dir, 'w2.sqlite'))).overview(90).entries.map((e) => `${e.date}|${e.line}|${e.type}|${e.hours}`);
      const b = svc.overview(90).entries.map((e) => `${e.date}|${e.line}|${e.type}|${e.hours}`);
      expect(a).toEqual(b);
      svc.store.close();
      vi.unstubAllEnvs();
      vi.stubEnv('WORKBENCH_DEMO_MODE', 'false');
      const real = new WorkLogService(new WorkLogStore(join(dir, 'w3.sqlite')));
      expect(real.overview(90).entries).toHaveLength(0);
      real.store.close();
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
