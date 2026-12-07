import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TaskLite } from '../src/services/productPortfolio';
import { SUB_ORDER, TaskStatusLog, WorkMixService, buildWorkMix, dayKey, windowStarts } from '../src/services/workMix';
import { WorkLogStore, type WorkEntry } from '../src/services/workLog';

const now = new Date(2026, 10, 4, 12, 0).getTime(); // Wednesday 2026-11-04
const DAY = 86_400_000;
let n = 0;
const task = (over: Partial<TaskLite> = {}): TaskLite => ({
  id: `t${++n}`, url: '', name: 'x', status: 'TO DO', type: 'Task', priority: null, catalog: '公众号业务', subCatalog: '产品研发', tags: [], sprints: [], hasDue: false, due: null, hasEpic: false, createdAt: '', editedAt: '', ...over,
});
const entry = (date: string, type: WorkEntry['type'], hours: number, source: WorkEntry['source'] = 'ui'): WorkEntry => ({ id: ++n, date, line: 'content', type, hours, note: '', outcome: null, createdAt: '', source });

describe('windows', () => {
  it('starts the week on Monday, the 30 days today-inclusive, and the quarter on its first day', () => {
    expect(windowStarts(now)).toEqual({ week: '2026-11-02', d30: '2026-10-06', quarter: '2026-10-01' });
    expect(windowStarts(new Date(2026, 0, 1, 12).getTime()).quarter).toBe('2026-01-01');
    expect(dayKey(now)).toBe('2026-11-04');
  });
});

describe('buildWorkMix', () => {
  it('counts tasks per Sub-Catalog (done / in progress / to do), ignoring epics, archived tasks and auto drafts', () => {
    const tasks = [
      task({ status: 'Done' }), task({ status: 'Doing' }), task({ status: 'Review' }), task({ status: 'TO DO' }), task({ status: 'Grooming' }),
      task({ subCatalog: '内容运营', status: 'Done' }),
      task({ type: 'Epic', status: 'Doing' }), task({ status: 'Archived' }), task({ catalog: '文章输出' }),
      task({ subCatalog: null, status: 'TO DO' }),
      task({ subCatalog: '商业化变现', status: null as never }),
    ];
    const mix = buildWorkMix({ tasks, events: [], entries: [], now, trackingSince: null });
    const by = Object.fromEntries(mix.rows.map((r) => [r.sub, r]));
    expect(by['产品研发']).toMatchObject({ total: 5, done: 1, inProgress: 2, todo: 2 });
    expect(by['内容运营']).toMatchObject({ total: 1, done: 1 });
    expect(by['未分类']).toMatchObject({ total: 1, todo: 1 });
    expect(by['商业化变现']).toMatchObject({ total: 1, done: 0, inProgress: 0, todo: 0 });
    expect(mix.totals).toEqual({ tasks: 8, done: 2, inProgress: 2, todo: 3, uncategorized: 1 });
    expect(mix.rows.map((r) => r.sub)).toEqual([...SUB_ORDER, '未分类']);
    expect(mix.trackingSince).toBeNull();
  });

  it('lists the tasks behind each number: doing before review, to-do by priority then due date, a few latest done ones', () => {
    const day = 86_400_000;
    const tasks = [
      task({ name: '待做-低', status: 'TO DO', priority: 'Low' }),
      task({ name: '待做-高-晚', status: 'TO DO', priority: 'High', due: '2026-11-30' }),
      task({ name: '待做-高-早', status: 'Grooming', priority: 'High', due: '2026-11-10' }),
      task({ name: '待做-无优先级', status: 'TO DO' }),
      task({ name: '验收中', status: 'Review', priority: 'High' }),
      task({ name: '在办中', status: 'Doing' }),
      ...Array.from({ length: 10 }, (_, i) => task({ name: `完成${i}`, status: 'Done', editedAt: new Date(now - i * day).toISOString() })),
      task({ name: '不显示的 Epic', type: 'Epic', status: 'Doing' }),
      task({ name: '不显示的归档', status: 'Archived' }),
    ];
    const r = buildWorkMix({ tasks, events: [], entries: [], now, trackingSince: null }).rows.find((x) => x.sub === '产品研发')!;
    expect(r.tasks.inProgress.map((t) => t.name)).toEqual(['在办中', '验收中']);
    expect(r.tasks.todo.map((t) => t.name)).toEqual(['待做-高-早', '待做-高-晚', '待做-低', '待做-无优先级']);
    expect(r.tasks.done.map((t) => t.name)).toEqual(['完成0', '完成1', '完成2', '完成3', '完成4', '完成5', '完成6', '完成7']);
    expect(r).toMatchObject({ done: 10, inProgress: 2, todo: 4 });
    expect(r.tasks.todo[0]).toEqual({ id: expect.any(String), name: '待做-高-早', url: '', status: 'Grooming', priority: 'High', due: '2026-11-10' });
  });

  it('counts a task once per window when it became Done inside it', () => {
    const at = (key: string) => new Date(`${key}T10:00:00`).getTime();
    const events = [
      { taskId: 'a', sub: '产品研发', to: 'Done', at: at('2026-11-03') },
      { taskId: 'a', sub: '产品研发', to: 'Done', at: at('2026-11-04') },
      { taskId: 'b', sub: '内容运营', to: 'Done', at: at('2026-10-20') },
      { taskId: 'c', sub: '内容运营', to: 'Done', at: at('2026-10-02') },
    ];
    const mix = buildWorkMix({ tasks: [], events, entries: [], now, trackingSince: at('2026-10-01') });
    const by = Object.fromEntries(mix.rows.map((r) => [r.sub, r]));
    expect(by['产品研发'].doneIn).toEqual({ week: 1, d30: 1, quarter: 1 });
    expect(by['内容运营'].doneIn).toEqual({ week: 0, d30: 1, quarter: 2 });
    expect(mix.trackingSince).toBe(new Date(at('2026-10-01')).toISOString());
  });

  it('sums the work-log hours by type — the type IS the Sub-Catalog — per window', () => {
    const entries = [
      entry('2026-11-04', '产品研发', 3), entry('2026-11-02', '产品研发', 1.5), entry('2026-10-20', '产品研发', 4),
      entry('2026-11-03', 'Growth流量增长', 1.5), entry('2026-11-04', '内容运营', 0.5, 'checkin'), entry('2026-11-04', '商业化变现', 2, 'agent'),
      entry('2026-09-15', '内容运营', 9), entry('2026-11-05', '内容运营', 9),
    ];
    const mix = buildWorkMix({ tasks: [], events: [], entries, now, trackingSince: null });
    const by = Object.fromEntries(mix.rows.map((r) => [r.sub, r]));
    expect(by['产品研发'].hours).toEqual({ week: 4.5, d30: 8.5, quarter: 8.5 });
    expect(by['Growth流量增长'].hours).toEqual({ week: 1.5, d30: 1.5, quarter: 1.5 });
    expect(by['内容运营'].hours).toEqual({ week: 0.5, d30: 0.5, quarter: 0.5 });
    expect(by['商业化变现'].hours).toEqual({ week: 2, d30: 2, quarter: 2 });
    expect(by['AI自动化'].hours).toEqual({ week: 0, d30: 0, quarter: 0 });
    expect(mix.rows.map((r) => r.sub)).toEqual([...SUB_ORDER]);
  });
});

describe('TaskStatusLog and the service', () => {
  let dir: string;
  let store: WorkLogStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mix-'));
    store = new WorkLogStore(join(dir, 'w.sqlite'));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('records a baseline first and then an event for each real status change', () => {
    const log = new TaskStatusLog(store);
    const a = task({ id: 'A', status: 'Doing' });
    const b = task({ id: 'B', status: 'Done', subCatalog: '内容运营' });
    expect(log.observe([a, b], now)).toBe(0);
    expect(log.doneEvents(0)).toEqual([]);
    expect(log.observe([a, b], now + DAY)).toBe(0);
    expect(log.observe([{ ...a, status: 'Done' }, b], now + 2 * DAY)).toBe(1);
    expect(log.doneEvents(0)).toEqual([{ taskId: 'A', sub: '产品研发', to: 'Done', at: now + 2 * DAY }]);
    expect(log.doneEvents(now + 3 * DAY)).toEqual([]);
    expect(log.trackingSince()).toBe(now);
    expect(log.observe([{ ...a, status: 'Review' }], now + 3 * DAY)).toBe(1);
    expect(log.doneEvents(0)).toHaveLength(1);
  });

  it('builds the mix from the loaded tasks, caches for a minute, and survives a Notion failure', async () => {
    let loads = 0;
    let fail = false;
    const tasks = [task({ id: 'A', status: 'Doing' })];
    const svc = new WorkMixService({
      loadTasks: async () => { loads += 1; if (fail) throw new Error('Notion 返回 500'); return tasks; },
      log: new TaskStatusLog(store),
      entries: () => [entry('2026-11-04', '产品研发', 2)],
    });
    const first = await svc.get({ now });
    expect(first.ok).toBe(true);
    expect(first.rows.find((r) => r.sub === '产品研发')).toMatchObject({ inProgress: 1, hours: { week: 2, d30: 2, quarter: 2 } });
    expect(await svc.get({ now: now + 30_000 })).toBe(first);
    expect(loads).toBe(1);
    tasks[0] = { ...tasks[0], status: 'Done' };
    const second = await svc.get({ now: now + 2 * DAY, refresh: true });
    expect(second.rows.find((r) => r.sub === '产品研发')).toMatchObject({ done: 1, doneIn: { week: 1, d30: 1, quarter: 1 } });
    fail = true;
    const broken = await svc.get({ now: now + 3 * DAY, refresh: true });
    expect(broken).toMatchObject({ ok: false, error: 'Notion 返回 500' });
    expect(broken.rows.find((r) => r.sub === '产品研发')!.hours.week).toBe(2);
  });
});
