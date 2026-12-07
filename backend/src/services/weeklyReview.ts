import type { Report } from './agentReport';
import { WorkLogError, localDateKey, weekStartKey, type WorkLogStore } from './workLog';

/**
 * Weekly review (周报与复盘): the owner's own written review + next-week commitments, and an automatic snapshot of the
 * week's key numbers so that weeks can be compared later. Local SQLite only.
 */

const DAY = 86_400_000;
const MAX_TEXT = 400;

export interface ReviewInput {
  reflection: string;
  mainOutcome: string;
  secondaryOutcomes: string[];
  notDoing: string;
}

export interface WeeklyReview extends ReviewInput {
  weekStart: string;
  updatedAt: string;
}

export interface WeeklySnapshot {
  weekStart: string;
  takenAt: string;
  weekHours: number;
  planHours: number;
  buckets: Record<string, number>;
  metrics: Record<string, number>;
}

export const SNAPSHOT_METRICS = ['wechat_followers', 'zsxq_members', 'zsxq_valid_members', 'zsxq_income_month', 'zsxq_income_total', 'xhs_followers', 'demo_users', 'demo_revenue'] as const;

const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\r/g, '').trim().slice(0, MAX_TEXT) : '');

export function validateReview(input: Record<string, unknown>): ReviewInput {
  const sec = Array.isArray(input.secondaryOutcomes) ? input.secondaryOutcomes : [];
  return {
    reflection: text(input.reflection),
    mainOutcome: text(input.mainOutcome),
    secondaryOutcomes: [text(sec[0]), text(sec[1])],
    notDoing: text(input.notDoing),
  };
}

export function snapshotFromReport(r: Report): WeeklySnapshot | null {
  const work = r.sections.work as { weekStart: string; weekHours: number; planHours: number; buckets: Array<{ bucket: string; actual: number }> } | undefined;
  if (!work) return null;
  const metrics: Record<string, number> = {};
  const lines = (r.sections.metrics as { lines: Record<string, { metrics: Array<{ id: string; value: number }> }> } | undefined)?.lines ?? {};
  for (const line of Object.values(lines)) for (const m of line.metrics) if ((SNAPSHOT_METRICS as readonly string[]).includes(m.id)) metrics[m.id] = m.value;
  return {
    weekStart: work.weekStart,
    takenAt: r.generatedAt,
    weekHours: work.weekHours,
    planHours: work.planHours,
    buckets: Object.fromEntries(work.buckets.map((b) => [b.bucket, b.actual])),
    metrics,
  };
}

export class WeeklyReviewService {
  constructor(private readonly store: WorkLogStore) {
    const db = store.database;
    db.exec(`CREATE TABLE IF NOT EXISTS weekly_reviews (
      week_start TEXT PRIMARY KEY,
      reflection TEXT NOT NULL DEFAULT '',
      main_outcome TEXT NOT NULL DEFAULT '',
      secondary_json TEXT NOT NULL DEFAULT '[]',
      not_doing TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`);
    db.exec('CREATE TABLE IF NOT EXISTS weekly_snapshots (week_start TEXT PRIMARY KEY, json TEXT NOT NULL, taken_at TEXT NOT NULL)');
  }

  private checkWeek(week: unknown, now: number): string {
    const w = String(week ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(w) || Number.isNaN(Date.parse(`${w}T00:00:00Z`))) throw new WorkLogError('BAD_WEEK', '周的起始日期格式应为 YYYY-MM-DD');
    if (weekStartKey(w) !== w) throw new WorkLogError('BAD_WEEK', '周的起始日期必须是周一');
    if (w > weekStartKey(localDateKey(now))) throw new WorkLogError('BAD_WEEK', '不能给未来的一周写复盘');
    if (w < localDateKey(now - 800 * DAY)) throw new WorkLogError('BAD_WEEK', '日期太久远');
    return w;
  }

  private rowToReview(r: { week_start: string; reflection: string; main_outcome: string; secondary_json: string; not_doing: string; updated_at: string }): WeeklyReview {
    let sec: string[] = [];
    try {
      sec = JSON.parse(r.secondary_json) as string[];
    } catch {
      /* ignore */
    }
    return { weekStart: r.week_start, reflection: r.reflection, mainOutcome: r.main_outcome, secondaryOutcomes: [sec[0] ?? '', sec[1] ?? ''], notDoing: r.not_doing, updatedAt: r.updated_at };
  }

  list(limit = 12): WeeklyReview[] {
    const rows = this.store.database.prepare('SELECT * FROM weekly_reviews ORDER BY week_start DESC LIMIT ?').all(Math.min(Math.max(limit, 1), 60)) as never[];
    return rows.map((r) => this.rowToReview(r));
  }

  put(week: unknown, input: Record<string, unknown>, now = Date.now()): WeeklyReview {
    const w = this.checkWeek(week, now);
    const v = validateReview(input);
    const updatedAt = new Date(now).toISOString();
    this.store.database
      .prepare(
        `INSERT INTO weekly_reviews (week_start, reflection, main_outcome, secondary_json, not_doing, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(week_start) DO UPDATE SET reflection = excluded.reflection, main_outcome = excluded.main_outcome, secondary_json = excluded.secondary_json, not_doing = excluded.not_doing, updated_at = excluded.updated_at`,
      )
      .run(w, v.reflection, v.mainOutcome, JSON.stringify(v.secondaryOutcomes), v.notDoing, updatedAt);
    return { weekStart: w, ...v, updatedAt };
  }

  recordSnapshot(report: Report): WeeklySnapshot | null {
    const snap = snapshotFromReport(report);
    if (!snap) return null;
    this.store.database
      .prepare('INSERT INTO weekly_snapshots (week_start, json, taken_at) VALUES (?, ?, ?) ON CONFLICT(week_start) DO UPDATE SET json = excluded.json, taken_at = excluded.taken_at')
      .run(snap.weekStart, JSON.stringify(snap), snap.takenAt);
    return snap;
  }

  snapshots(limit = 12): WeeklySnapshot[] {
    const rows = this.store.database.prepare('SELECT json FROM weekly_snapshots ORDER BY week_start DESC LIMIT ?').all(Math.min(Math.max(limit, 1), 60)) as Array<{ json: string }>;
    return rows.flatMap((r) => {
      try {
        return [JSON.parse(r.json) as WeeklySnapshot];
      } catch {
        return [];
      }
    });
  }
}
