import type { TaskLite } from './productPortfolio';
import { isAutoDraft } from './productPortfolio';
import { redactText } from './redact';
import { WORK_TYPES, type WorkEntry, type WorkLogStore } from './workLog';

/**
 * 工作内容分布：按 Notion 任务的 Sub-Catalog（产品研发 / 内容运营 / Growth流量增长 / AI自动化 / 平台运维 / 商业化变现）
 * 看“做了多少事”；工时记录的“工作类型”和 Sub-Catalog 是同一组，所以“花了多少时间”直接按类型汇总。
 *
 * Notion 没有“完成日期”，页面的“最后编辑时间”也会被改分类、补字段弄乱，所以“某段时间完成了几件”是工作台自己记下来的：
 * 每次读到任务就和上一次的状态比，变成 Done 的那一刻记一条（从第一次读到的那天开始累积）。
 */

/** 和工时记录的工作类型是同一组（也就是 Notion 任务库 Sub-Catalog 的选项） */
export const SUB_ORDER = WORK_TYPES;
export const UNCATEGORIZED = '未分类';

export type WindowId = 'week' | 'd30' | 'quarter';
const WINDOWS: WindowId[] = ['week', 'd30', 'quarter'];
const DAY = 86_400_000;

export interface MixTask {
  id: string;
  name: string;
  url: string;
  status: string;
  priority: string | null;
  due: string | null;
}

export const DONE_SHOWN = 8;

export interface MixRow {
  sub: string;
  total: number;
  done: number;
  inProgress: number;
  todo: number;
  doneIn: Record<WindowId, number>;
  hours: Record<WindowId, number>;
  /** 展开看：在办（Doing、Review）、待做、最近完成的几件（done 总数在 `done` 里） */
  tasks: { inProgress: MixTask[]; todo: MixTask[]; done: MixTask[] };
}

export interface WorkMix {
  generatedAt: string;
  ok: boolean;
  error: string | null;
  windows: Record<WindowId, { from: string; to: string }>;
  rows: MixRow[];
  /** 工作台开始记录任务状态变化的时间；之前完成的只能算进“累计已完成” */
  trackingSince: string | null;
  totals: { tasks: number; done: number; inProgress: number; todo: number; uncategorized: number };
}

export function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function windowStarts(now: number): Record<WindowId, string> {
  const d = new Date(now);
  const dow = (d.getDay() + 6) % 7;
  const qMonth = Math.floor(d.getMonth() / 3) * 3;
  return {
    week: dayKey(now - dow * DAY),
    d30: dayKey(now - 29 * DAY),
    quarter: dayKey(new Date(d.getFullYear(), qMonth, 1, 12).getTime()),
  };
}

// ---------------------------------------------------------------- store

export interface StatusEvent {
  taskId: string;
  sub: string;
  to: string;
  at: number;
}

export class TaskStatusLog {
  constructor(private readonly store: WorkLogStore) {
    store.database.exec(`CREATE TABLE IF NOT EXISTS task_status (task_id TEXT PRIMARY KEY, status TEXT NOT NULL, seen_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS task_status_events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, sub TEXT NOT NULL, from_status TEXT, to_status TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_task_events_at ON task_status_events (to_status, at);`);
  }

  /** 第一次见到只记基线；以后状态变了记一条事件。返回这次新记的事件数。 */
  observe(tasks: Array<Pick<TaskLite, 'id' | 'status' | 'subCatalog'>>, now: number): number {
    const db = this.store.database;
    const get = db.prepare('SELECT status FROM task_status WHERE task_id = ?');
    const put = db.prepare('INSERT INTO task_status (task_id, status, seen_at) VALUES (?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET status = excluded.status, seen_at = excluded.seen_at');
    const ev = db.prepare('INSERT INTO task_status_events (task_id, sub, from_status, to_status, at) VALUES (?, ?, ?, ?, ?)');
    let n = 0;
    db.transaction(() => {
      for (const t of tasks) {
        const prev = get.get(t.id) as { status: string } | undefined;
        if (prev && prev.status !== t.status) {
          ev.run(t.id, t.subCatalog ?? UNCATEGORIZED, prev.status, t.status, now);
          n += 1;
        }
        if (!prev || prev.status !== t.status) put.run(t.id, t.status, now);
      }
    })();
    return n;
  }

  doneEvents(sinceMs: number): StatusEvent[] {
    return this.store.database
      .prepare("SELECT task_id AS taskId, sub, to_status AS 'to', at FROM task_status_events WHERE to_status = 'Done' AND at >= ? ORDER BY at")
      .all(sinceMs) as StatusEvent[];
  }

  trackingSince(): number | null {
    const row = this.store.database.prepare('SELECT MIN(seen_at) AS t FROM task_status').get() as { t: number | null };
    return row.t;
  }
}

// ---------------------------------------------------------------- pure builder

const IN_PROGRESS = new Set(['Doing', 'Review']);
const TODO = new Set(['TO DO', 'Grooming']);

export function buildWorkMix(input: { tasks: TaskLite[]; events: StatusEvent[]; entries: WorkEntry[]; now: number; trackingSince: number | null }): Omit<WorkMix, 'ok' | 'error'> {
  const { now } = input;
  const starts = windowStarts(now);
  const today = dayKey(now);
  const real = input.tasks.filter((t) => !isAutoDraft(t) && t.type !== 'Epic' && t.status !== 'Archived');
  const rows = new Map<string, MixRow>();
  const row = (sub: string): MixRow => {
    let r = rows.get(sub);
    if (!r) {
      r = { sub, total: 0, done: 0, inProgress: 0, todo: 0, doneIn: { week: 0, d30: 0, quarter: 0 }, hours: { week: 0, d30: 0, quarter: 0 }, tasks: { inProgress: [], todo: [], done: [] } };
      rows.set(sub, r);
    }
    return r;
  };
  for (const s of SUB_ORDER) row(s);
  const totals = { tasks: 0, done: 0, inProgress: 0, todo: 0, uncategorized: 0 };
  for (const t of real) {
    const sub = t.subCatalog && (SUB_ORDER as readonly string[]).includes(t.subCatalog) ? t.subCatalog : t.subCatalog ?? UNCATEGORIZED;
    const r = row(sub);
    r.total += 1;
    totals.tasks += 1;
    if (sub === UNCATEGORIZED) totals.uncategorized += 1;
    const brief: MixTask = { id: t.id, name: redactText(t.name, 90), url: t.url, status: t.status, priority: t.priority, due: t.due };
    if (t.status === 'Done') { r.done += 1; totals.done += 1; r.tasks.done.push(brief); }
    else if (IN_PROGRESS.has(t.status)) { r.inProgress += 1; totals.inProgress += 1; r.tasks.inProgress.push(brief); }
    else if (TODO.has(t.status)) { r.todo += 1; totals.todo += 1; r.tasks.todo.push(brief); }
  }
  const edited = new Map(real.map((t) => [t.id, Date.parse(t.editedAt) || 0]));
  const PRIO: Record<string, number> = { P1: 0, High: 1, Meduim: 2, Medium: 2, Low: 3 };
  const prio = (t: MixTask) => (t.priority != null && t.priority in PRIO ? PRIO[t.priority] : 9);
  const byDue = (a: MixTask, b: MixTask) => (a.due ?? '9999').localeCompare(b.due ?? '9999');
  for (const r of rows.values()) {
    r.tasks.inProgress.sort((a, b) => (a.status === b.status ? prio(a) - prio(b) || byDue(a, b) : a.status === 'Doing' ? -1 : 1));
    r.tasks.todo.sort((a, b) => prio(a) - prio(b) || byDue(a, b));
    r.tasks.done.sort((a, b) => (edited.get(b.id) ?? 0) - (edited.get(a.id) ?? 0));
    r.tasks.done = r.tasks.done.slice(0, DONE_SHOWN);
  }
  const seen = new Set<string>();
  for (const e of input.events) {
    const key = e.taskId;
    const day = dayKey(e.at);
    for (const w of WINDOWS) {
      if (day >= starts[w] && !seen.has(`${w}:${key}`)) {
        seen.add(`${w}:${key}`);
        row(e.sub).doneIn[w] += 1;
      }
    }
  }
  for (const en of input.entries) {
    for (const w of WINDOWS) {
      if (en.date >= starts[w] && en.date <= today) row(en.type).hours[w] += en.hours;
    }
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  const list = [...rows.values()].filter((r) => r.total > 0 || (SUB_ORDER as readonly string[]).includes(r.sub) || WINDOWS.some((w) => r.hours[w] > 0 || r.doneIn[w] > 0));
  for (const r of list) for (const w of WINDOWS) r.hours[w] = round(r.hours[w]);
  list.sort((a, b) => {
    const ia = (SUB_ORDER as readonly string[]).indexOf(a.sub);
    const ib = (SUB_ORDER as readonly string[]).indexOf(b.sub);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return {
    generatedAt: new Date(now).toISOString(),
    windows: { week: { from: starts.week, to: today }, d30: { from: starts.d30, to: today }, quarter: { from: starts.quarter, to: today } },
    rows: list,
    trackingSince: input.trackingSince ? new Date(input.trackingSince).toISOString() : null,
    totals,
  };
}

// ---------------------------------------------------------------- service

export class WorkMixService {
  private cache: { at: number; value: WorkMix } | null = null;

  constructor(
    private readonly deps: {
      loadTasks: () => Promise<TaskLite[]>;
      log: TaskStatusLog;
      entries: (sinceDays: number, now: number) => WorkEntry[];
    },
  ) {}

  async get(opts: { refresh?: boolean; now?: number } = {}): Promise<WorkMix> {
    const now = opts.now ?? Date.now();
    if (!opts.refresh && this.cache && now - this.cache.at < 60_000) return this.cache.value;
    let value: WorkMix;
    try {
      const tasks = await this.deps.loadTasks();
      this.deps.log.observe(tasks.filter((t) => !isAutoDraft(t) && t.type !== 'Epic'), now);
      const quarterStart = parseDay(windowStarts(now).quarter);
      const events = this.deps.log.doneEvents(quarterStart);
      value = { ok: true, error: null, ...buildWorkMix({ tasks, events, entries: this.deps.entries(100, now), now, trackingSince: this.deps.log.trackingSince() }) };
    } catch (e) {
      const empty = buildWorkMix({ tasks: [], events: [], entries: this.deps.entries(100, now), now, trackingSince: this.deps.log.trackingSince() });
      value = { ok: false, error: e instanceof Error ? e.message : '读取任务失败', ...empty };
    }
    this.cache = { at: now, value };
    return value;
  }
}

function parseDay(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0).getTime();
}
