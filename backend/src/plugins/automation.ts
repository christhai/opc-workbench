/** 各 AI 助手“自动化/定时任务”只读总览的统一形状（WorkBuddy、Claude Code 共用；OpenClaw 有自己更丰富的形状）。 */

export type AutomationSource = 'workbuddy' | 'claude-code';

export interface AutomationJobCell {
  date: string;
  ok: number;
  failed: number;
}

export interface AutomationJob {
  id: string;
  name: string;
  description: string | null;
  /** null = 来源没有暴露启用状态 */
  enabled: boolean | null;
  /** 人话的调度描述；null = 来源没有暴露调度 */
  schedule: string | null;
  model: string | null;
  skills: string[];
  nextRunAt: number | null;
  lastRunAt: number | null;
  runs: number;
  ok: number;
  failed: number;
  successRate: number | null;
  cells: AutomationJobCell[];
}

export interface AutomationOverview {
  source: AutomationSource;
  generatedAt: string;
  days: string[];
  dataSource: { available: boolean; error?: string; note?: string };
  jobs: AutomationJob[];
}

const DAY = 86_400_000;

export function localDateKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function lastDays(days: number, now = Date.now()): string[] {
  const n = Math.min(Math.max(Math.floor(days) || 14, 7), 60);
  return Array.from({ length: n }, (_, i) => localDateKey(now - (n - 1 - i) * DAY));
}

export function emptyCells(days: string[]): AutomationJobCell[] {
  return days.map((date) => ({ date, ok: 0, failed: 0 }));
}

export function unavailable(source: AutomationSource, days: string[], error: string, now = Date.now()): AutomationOverview {
  return { source, generatedAt: new Date(now).toISOString(), days, dataSource: { available: false, error }, jobs: [] };
}
