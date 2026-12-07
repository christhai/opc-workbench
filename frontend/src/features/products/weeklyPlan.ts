import { LINES, type LineId } from './productStrategy';

/** 每周时间计划：直接给每个产品、“自动化与工具”和“AI 学习与实践”定小时数；产品里小时数越多，优先级越高。 */
export interface WeeklyPlan {
  content: number;
  xhs: number;
  demo: number;
  reserve: number;
  agent: number;
}

export type PlanKey = keyof WeeklyPlan;

export const DEFAULT_PLAN: WeeklyPlan = { content: 10, xhs: 8, demo: 4, reserve: 2, agent: 2 };
export const PLAN_KEY = 'opc.products.plan.v2';
export const PLAN_STEP = 0.5;
export const PLAN_MAX = 60;

const KEYS: PlanKey[] = ['content', 'xhs', 'demo', 'reserve', 'agent'];

export function clampHours(v: unknown, fallback = 0): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(PLAN_MAX, Math.max(0, n)) / PLAN_STEP) * PLAN_STEP;
}

/** Validates untrusted JSON (localStorage) and falls back to the defaults field by field. */
export function parsePlan(raw: string | null): WeeklyPlan {
  const plan = { ...DEFAULT_PLAN };
  if (!raw) return plan;
  try {
    const j = JSON.parse(raw) as Partial<Record<PlanKey, unknown>>;
    for (const k of KEYS) if (j[k] !== undefined && j[k] !== null && j[k] !== '') plan[k] = clampHours(j[k], plan[k]);
  } catch {
    /* keep defaults */
  }
  return plan;
}

export function loadPlan(): WeeklyPlan {
  try {
    return parsePlan(window.localStorage.getItem(PLAN_KEY));
  } catch {
    return { ...DEFAULT_PLAN };
  }
}

export function setHours(plan: WeeklyPlan, key: PlanKey, hours: number): WeeklyPlan {
  return { ...plan, [key]: clampHours(hours, plan[key]) };
}

export function bumpHours(plan: WeeklyPlan, key: PlanKey, delta: number): WeeklyPlan {
  return setHours(plan, key, plan[key] + delta);
}

export function planTotal(plan: WeeklyPlan): number {
  return KEYS.reduce((a, k) => a + plan[k], 0);
}

export function isDefaultPlan(plan: WeeklyPlan): boolean {
  return KEYS.every((k) => plan[k] === DEFAULT_PLAN[k]);
}

/** 产品按计划小时数从高到低排序（相同时保持固定顺序），排第一的就是当前最优先的。 */
export function rankByHours(plan: WeeklyPlan): LineId[] {
  return LINES.map((l, i) => ({ id: l.id, i, h: plan[l.id] }))
    .sort((a, b) => b.h - a.h || a.i - b.i)
    .map((x) => x.id);
}

/** 决定启动时用服务器上的计划还是本机缓存：服务器存过就以服务器为准；没存过而本机改过，就把本机的上传。 */
export function reconcilePlan(server: { plan: unknown; saved: boolean }, local: WeeklyPlan): { plan: WeeklyPlan; pushLocal: boolean } {
  if (server.saved) return { plan: parsePlan(JSON.stringify(server.plan)), pushLocal: false };
  return { plan: local, pushLocal: !isDefaultPlan(local) };
}
