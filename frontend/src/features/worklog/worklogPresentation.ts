import type { WorkEntry, WorkLine, WorkType } from '../../types';

export const LINE_ORDER: WorkLine[] = ['content', 'xhs', 'demo', 'infra', 'agent', 'other'];

export const LINE_LABEL: Record<WorkLine, string> = {
  content: '公众号业务',
  xhs: '小红书业务',
  demo: '示例产品',
  infra: '自动化与工具',
  agent: 'AI 学习与实践',
  other: '其他',
};

export const TYPE_ORDER: WorkType[] = ['产品研发', '内容运营', 'Growth流量增长', 'AI自动化', '平台运维', '商业化变现', '客户咨询服务', '经营管理', '学习研究'];

export const TYPE_LABEL: Record<WorkType, string> = {
  产品研发: '产品研发',
  内容运营: '内容运营',
  Growth流量增长: 'Growth流量增长',
  AI自动化: 'AI自动化',
  平台运维: '平台运维',
  商业化变现: '商业化变现',
  客户咨询服务: '客户咨询服务',
  经营管理: '经营管理',
  学习研究: '学习研究',
};

export type Bucket = 'content' | 'xhs' | 'demo' | 'reserve' | 'agent' | 'unplanned';

/** 计划是按各个产品 + 自动化与工具 + AI 学习实践来分的：其他算计划外。 */
export const BUCKET_OF: Record<WorkLine, Bucket> = {
  content: 'content',
  xhs: 'xhs',
  demo: 'demo',
  infra: 'reserve',
  agent: 'agent',
  other: 'unplanned',
};

export const BUCKET_LABEL: Record<Bucket, string> = {
  content: '公众号业务（含私域社群）',
  xhs: '小红书业务',
  demo: '示例产品',
  reserve: '自动化与工具',
  agent: 'AI 学习与实践',
  unplanned: '计划外 / 其他',
};

export const BUCKET_ORDER: Bucket[] = ['content', 'xhs', 'demo', 'reserve', 'agent', 'unplanned'];

export type Plan = Record<Exclude<Bucket, 'unplanned'>, number>;

// ---------------------------------------------------------------- dates (YYYY-MM-DD keys, local calendar)

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

/** 记一笔时的默认日期：凌晨 4 点前还算“昨天”（深夜干活、过了零点才记的常见情况）。 */
export function defaultEntryDate(now: Date = new Date(), cutoffHour = 4): string {
  const d = new Date(now);
  if (d.getHours() < cutoffHour) d.setDate(d.getDate() - 1);
  return dayKey(d);
}

export function addDays(key: string, n: number): string {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

/** 周一为一周的开始。 */
export function weekStartKey(todayKey: string): string {
  const d = parseKey(todayKey);
  const offset = (d.getDay() + 6) % 7;
  return addDays(todayKey, -offset);
}

export function fmtHours(h: number): string {
  const r = Math.round(h * 100) / 100;
  return `${Number.isInteger(r) ? r : r.toFixed(r * 10 === Math.round(r * 10) ? 1 : 2)}h`;
}

// ---------------------------------------------------------------- aggregation

export function sumRange(entries: WorkEntry[], from: string, to: string, pick?: (e: WorkEntry) => boolean): number {
  return entries.filter((e) => e.date >= from && e.date <= to && (!pick || pick(e))).reduce((a, e) => a + e.hours, 0);
}

export type BudgetTone = 'ok' | 'warn' | 'bad' | 'low' | 'none';

export interface BudgetRow {
  bucket: Bucket;
  label: string;
  planned: number;
  actual: number;
  ratio: number | null;
  tone: BudgetTone;
  hint: string;
}

export function budgetRows(entries: WorkEntry[], plan: Plan, weekStart: string, todayKey: string): BudgetRow[] {
  const weekEnd = addDays(weekStart, 6);
  const elapsed = Math.min(7, Math.max(1, Math.round((parseKey(todayKey).getTime() - parseKey(weekStart).getTime()) / 86_400_000) + 1));
  const rows = BUCKET_ORDER.map<BudgetRow>((bucket) => {
    const planned = bucket === 'unplanned' ? 0 : plan[bucket];
    const actual = sumRange(entries, weekStart, weekEnd, (e) => BUCKET_OF[e.line] === bucket);
    const ratio = planned > 0 ? actual / planned : null;
    let tone: BudgetTone = 'ok';
    let hint = '';
    if (bucket === 'unplanned') {
      tone = actual > 0 ? 'warn' : 'none';
      hint = actual > 0 ? '计划外投入' : '';
    } else if (ratio != null && ratio > 1.5) {
      tone = 'bad';
      hint = '超出计划 50% 以上';
    } else if (ratio != null && ratio > 1.2) {
      tone = 'warn';
      hint = '超出计划';
    } else if (ratio != null && elapsed >= 5 && ratio < 0.5) {
      tone = 'low';
      hint = '本周过半，投入明显偏少';
    }
    return { bucket, label: BUCKET_LABEL[bucket], planned, actual, ratio, tone, hint };
  });
  return rows.filter((r) => r.bucket !== 'unplanned' || r.actual > 0);
}

export interface DayBar {
  date: string;
  label: string;
  total: number;
  byLine: Record<WorkLine, number>;
}

export function dailySeries(entries: WorkEntry[], days: number, todayKey: string): DayBar[] {
  const out: DayBar[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = addDays(todayKey, -i);
    const byLine = Object.fromEntries(LINE_ORDER.map((l) => [l, 0])) as Record<WorkLine, number>;
    for (const e of entries) if (e.date === date) byLine[e.line] += e.hours;
    const total = LINE_ORDER.reduce((a, l) => a + byLine[l], 0);
    out.push({ date, label: `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`, total, byLine });
  }
  return out;
}

export interface WeekSummary {
  thisWeek: number;
  lastWeek: number;
  daysLogged: number;
  todayHours: number;
}

export function weekSummary(entries: WorkEntry[], todayKey: string): WeekSummary {
  const start = weekStartKey(todayKey);
  const end = addDays(start, 6);
  const lastStart = addDays(start, -7);
  const logged = new Set(entries.filter((e) => e.date >= start && e.date <= end).map((e) => e.date));
  return {
    thisWeek: sumRange(entries, start, end),
    lastWeek: sumRange(entries, lastStart, addDays(start, -1)),
    daysLogged: logged.size,
    todayHours: sumRange(entries, todayKey, todayKey),
  };
}

export function boardInsights(rows: BudgetRow[], summary: WeekSummary): string[] {
  if (summary.thisWeek === 0) return ['本周还没有记录。花了时间就记一笔，哪怕只有半小时，几天后这里才有东西可看。'];
  const out: string[] = [];
  const total = rows.reduce((a, r) => a + r.actual, 0);
  const top = [...rows].sort((a, b) => b.actual - a.actual)[0];
  if (top && total > 0) out.push(`本周投入最多的是「${top.label}」：${fmtHours(top.actual)}，占 ${Math.round((top.actual / total) * 100)}%。`);
  const priority = [...rows].filter((r) => r.bucket !== 'unplanned' && r.bucket !== 'reserve' && r.bucket !== 'agent').sort((a, b) => b.planned - a.planned)[0];
  if (priority && top && top.bucket !== priority.bucket && top.bucket !== 'reserve' && priority.actual < priority.planned * 0.5) {
    out.push(`按你的优先级，「${priority.label}」计划 ${fmtHours(priority.planned)}，目前只投入了 ${fmtHours(priority.actual)}。`);
  }
  for (const r of rows) {
    if (r.tone === 'bad' || r.tone === 'warn') {
      if (r.bucket === 'unplanned') out.push(`有 ${fmtHours(r.actual)} 计划外投入，想想它值不值得。`);
      else out.push(`「${r.label}」已用 ${fmtHours(r.actual)}，超出计划 ${fmtHours(r.planned)} 的 ${Math.round(((r.actual - r.planned) / r.planned) * 100)}%。`);
    }
  }
  return out.slice(0, 3);
}
