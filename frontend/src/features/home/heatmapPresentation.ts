import type { WorkEntry, WorkLine } from '../../types';

export interface DayStat {
  hours: number;
  count: number;
  byLine: Partial<Record<WorkLine, number>>;
}

export interface HeatCell {
  date: string;
  hours: number;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  future: boolean;
  today: boolean;
}

export const WEEKDAY_SHORT = ['一', '二', '三', '四', '五', '六', '日'];
const DAY = 86_400_000;

export function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function dayKeyOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parse(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

export function addDays(key: string, n: number): string {
  return dayKeyOf(new Date(parse(key).getTime() + n * DAY));
}

/** 0 = 周一 … 6 = 周日 */
export function weekdayIndex(key: string): number {
  return (parse(key).getDay() + 6) % 7;
}

/** 每天的工时 → 颜色深浅：0 没记录；≤1 小时；≤3；≤6；更多 */
export function heatLevel(hours: number): HeatCell['level'] {
  if (!(hours > 0)) return 0;
  if (hours <= 1) return 1;
  if (hours <= 3) return 2;
  if (hours <= 6) return 3;
  return 4;
}

export function aggregate(entries: Pick<WorkEntry, 'date' | 'hours' | 'line'>[]): Map<string, DayStat> {
  const out = new Map<string, DayStat>();
  for (const e of entries) {
    const s = out.get(e.date) ?? { hours: 0, count: 0, byLine: {} };
    s.hours = Math.round((s.hours + e.hours) * 100) / 100;
    s.count += 1;
    s.byLine[e.line] = Math.round(((s.byLine[e.line] ?? 0) + e.hours) * 100) / 100;
    out.set(e.date, s);
  }
  return out;
}

export interface RangeGrid {
  /** 每一列是一周（周一到周日）；不在这个时间段里的格子是 null */
  weeks: Array<Array<HeatCell | null>>;
  monthLabels: Array<{ col: number; label: string }>;
  totals: { hours: number; days: number; best: { date: string; hours: number } | null };
}

export type RangeKind = 'month' | 'quarter' | 'half' | 'year';
export const RANGE_LABEL: Record<RangeKind, string> = { month: '月', quarter: '季度', half: '半年', year: '全年' };
export const RANGE_ORDER: RangeKind[] = ['month', 'quarter', 'half', 'year'];

export interface DateRange {
  kind: RangeKind;
  start: string;
  end: string;
  label: string;
}

function lastDayOfMonth(y: number, m: number): string {
  return dayKeyOf(new Date(y, m, 0, 12));
}

/** 包含 date 的那个自然月 / 季度 / 半年 / 年 */
export function rangeOf(kind: RangeKind, date: string): DateRange {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  if (kind === 'month') return { kind, start: `${y}-${pad(m)}-01`, end: lastDayOfMonth(y, m), label: `${y} 年 ${m} 月` };
  if (kind === 'quarter') {
    const q = Math.floor((m - 1) / 3);
    return { kind, start: `${y}-${pad(q * 3 + 1)}-01`, end: lastDayOfMonth(y, q * 3 + 3), label: `${y} 年第 ${q + 1} 季度（${q * 3 + 1}–${q * 3 + 3} 月）` };
  }
  if (kind === 'half') {
    const h = m <= 6 ? 0 : 1;
    return { kind, start: `${y}-${h ? '07' : '01'}-01`, end: lastDayOfMonth(y, h ? 12 : 6), label: `${y} 年${h ? '下' : '上'}半年（${h ? '7–12' : '1–6'} 月）` };
  }
  return { kind, start: `${y}-01-01`, end: `${y}-12-31`, label: `${y} 年` };
}

/** 上一个（-1）或下一个（+1）同类时间段 */
export function shiftRange(r: DateRange, dir: -1 | 1): DateRange {
  return rangeOf(r.kind, dir < 0 ? addDays(r.start, -1) : addDays(r.end, 1));
}

/** 每一格的边长（像素）：时间段越短，格子越大，月和季度的格子里能写日期数字 */
export function cellSizeFor(weeks: number): number {
  return weeks <= 6 ? 46 : weeks <= 14 ? 34 : weeks <= 27 ? 24 : 17;
}

export function buildRange(range: Pick<DateRange, 'start' | 'end'>, stats: Map<string, DayStat>, today: string): RangeGrid {
  const first = range.start;
  const last = range.end;
  const start = addDays(first, -weekdayIndex(first));
  const weeks: RangeGrid['weeks'] = [];
  const monthLabels: RangeGrid['monthLabels'] = [];
  let hours = 0;
  let days = 0;
  let best: RangeGrid['totals']['best'] = null;
  let lastLabelCol = -10;
  for (let c = 0, cur = start; cur <= last; c += 1) {
    const week: Array<HeatCell | null> = [];
    for (let r = 0; r < 7; r += 1, cur = addDays(cur, 1)) {
      if (cur < first || cur > last) {
        week.push(null);
        continue;
      }
      const s = stats.get(cur);
      const h = s?.hours ?? 0;
      week.push({ date: cur, hours: h, count: s?.count ?? 0, level: heatLevel(h), future: cur > today, today: cur === today });
      if (h > 0) {
        hours += h;
        days += 1;
        if (!best || h > best.hours) best = { date: cur, hours: h };
      }
      if ((cur.endsWith('-01') || cur === first) && c - lastLabelCol >= 3) {
        monthLabels.push({ col: c, label: `${Number(cur.slice(5, 7))}月` });
        lastLabelCol = c;
      }
    }
    weeks.push(week);
  }
  return { weeks, monthLabels, totals: { hours: Math.round(hours * 100) / 100, days, best } };
}

export function buildYear(year: number, stats: Map<string, DayStat>, today: string): RangeGrid {
  return buildRange(rangeOf('year', `${year}-06-15`), stats, today);
}

/** 连续有记录的天数：从今天往前数；今天还没记就从昨天数 */
export function streak(stats: Map<string, DayStat>, today: string): number {
  let cur = (stats.get(today)?.hours ?? 0) > 0 ? today : addDays(today, -1);
  let n = 0;
  while ((stats.get(cur)?.hours ?? 0) > 0) {
    n += 1;
    cur = addDays(cur, -1);
  }
  return n;
}

export function cellTitle(c: HeatCell, lineLabel: (l: WorkLine) => string, stat?: DayStat): string {
  const head = `${c.date} 周${WEEKDAY_SHORT[weekdayIndex(c.date)]}`;
  if (c.future) return `${head}（还没到）`;
  if (!stat || c.hours <= 0) return `${head}：没有记录`;
  const lines = Object.entries(stat.byLine)
    .sort((a, b) => b[1] - a[1])
    .map(([l, h]) => `${lineLabel(l as WorkLine)} ${h}h`)
    .join('、');
  return `${head}：${c.hours} 小时，${c.count} 条（${lines}）`;
}
