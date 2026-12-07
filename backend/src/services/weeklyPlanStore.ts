import { WorkLogError, type WorkLogStore } from './workLog';

/** Weekly time plan (hours per week). Stored on the server so that reports can compare plan vs actual. */
export interface WeeklyPlan {
  content: number;
  xhs: number;
  demo: number;
  reserve: number;
  agent: number;
}

export const PLAN_KEYS = ['content', 'xhs', 'demo', 'reserve', 'agent'] as const;
export const DEFAULT_PLAN: WeeklyPlan = { content: 10, xhs: 8, demo: 4, reserve: 2, agent: 2 };
export const PLAN_MAX = 60;

export function clampHours(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return Math.round(Math.min(PLAN_MAX, Math.max(0, n)) * 2) / 2;
}

export interface PlanState {
  plan: WeeklyPlan;
  /** false = nothing was ever saved, `plan` is the default */
  saved: boolean;
  updatedAt: string | null;
}

export class PlanService {
  constructor(private readonly store: WorkLogStore) {
    store.database.exec('CREATE TABLE IF NOT EXISTS weekly_plan (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, updated_at TEXT NOT NULL)');
  }

  get(): PlanState {
    const row = this.store.database.prepare('SELECT json, updated_at AS updatedAt FROM weekly_plan WHERE id = 1').get() as { json: string; updatedAt: string } | undefined;
    if (!row) return { plan: { ...DEFAULT_PLAN }, saved: false, updatedAt: null };
    const plan = { ...DEFAULT_PLAN };
    try {
      const j = JSON.parse(row.json) as Record<string, unknown>;
      for (const k of PLAN_KEYS) {
        const v = clampHours(j[k]);
        if (v != null) plan[k] = v;
      }
    } catch {
      /* corrupted row: fall back to defaults */
    }
    return { plan, saved: true, updatedAt: row.updatedAt };
  }

  /** Partial updates are allowed; unknown keys are ignored, invalid numbers are rejected. */
  put(input: Record<string, unknown>, now = Date.now()): PlanState {
    const next = { ...this.get().plan };
    let touched = 0;
    for (const k of PLAN_KEYS) {
      if (input[k] === undefined) continue;
      const v = clampHours(input[k]);
      if (v == null) throw new WorkLogError('BAD_PLAN', `${k} 必须是数字（小时）`);
      next[k] = v;
      touched += 1;
    }
    if (touched === 0) throw new WorkLogError('BAD_PLAN', '没有可保存的字段');
    const updatedAt = new Date(now).toISOString();
    this.store.database
      .prepare('INSERT INTO weekly_plan (id, json, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at')
      .run(JSON.stringify(next), updatedAt);
    return { plan: next, saved: true, updatedAt };
  }
}
