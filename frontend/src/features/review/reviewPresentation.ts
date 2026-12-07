import type { ReportBucket, ReportMetricRow, WeeklyReviewRow, WeeklySnapshotRow } from '../../types';
import { formatValue } from '../products/metricsPresentation';
import { addDaysKey } from '../checkin/checkinPresentation';

export const prevWeekStart = (weekStart: string): string => addDaysKey(weekStart, -7);

export function weekRangeLabel(weekStart: string): string {
  const end = addDaysKey(weekStart, 6);
  const f = (k: string) => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`;
  return `${f(weekStart)}–${f(end)}`;
}

export type BudgetTone = 'ok' | 'warn' | 'bad' | 'low' | 'none';

/** 周内第几天（1=周一 … 7=周日）。 */
export function dayOfWeekIndex(today: string, weekStart: string): number {
  const a = Date.parse(`${today}T12:00:00Z`);
  const b = Date.parse(`${weekStart}T12:00:00Z`);
  return Math.min(7, Math.max(1, Math.round((a - b) / 86_400_000) + 1));
}

export function bucketTone(b: Pick<ReportBucket, 'bucket' | 'planned' | 'actual' | 'pct'>, dayIndex: number): BudgetTone {
  if (b.bucket === 'unplanned') return b.actual > 0 ? 'warn' : 'none';
  if (b.pct == null) return 'none';
  if (b.pct > 150) return 'bad';
  if (b.pct > 120) return 'warn';
  if (dayIndex >= 5 && b.pct < 50) return 'low';
  return 'ok';
}

export type ChangeTone = 'good' | 'bad' | 'flat' | 'none';

export function changeText(m: Pick<ReportMetricRow, 'weekChange' | 'unit' | 'higherIsBetter'>): { text: string; tone: ChangeTone } {
  if (m.weekChange == null) return { text: '—', tone: 'none' };
  if (m.weekChange === 0) return { text: '持平', tone: 'flat' };
  const up = m.weekChange > 0;
  return { text: `${up ? '▲' : '▼'} ${formatValue(Math.abs(m.weekChange), m.unit)}`, tone: up === m.higherIsBetter ? 'good' : 'bad' };
}

export interface HistoryRow {
  weekStart: string;
  label: string;
  hours: number;
  planHours: number;
  buckets: Record<string, number>;
  metrics: Record<string, number>;
  /** 与上一周快照相比的变化（没有上一周时为 null） */
  deltas: Record<string, number | null>;
  review: WeeklyReviewRow | null;
}

export function historyRows(snapshots: WeeklySnapshotRow[], reviews: WeeklyReviewRow[], limit = 8): HistoryRow[] {
  const sorted = [...snapshots].sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  const reviewBy = new Map(reviews.map((r) => [r.weekStart, r] as const));
  return sorted.slice(0, limit).map((s, i) => {
    const prev = sorted[i + 1];
    const deltas: Record<string, number | null> = {};
    for (const [k, v] of Object.entries(s.metrics)) deltas[k] = prev && prev.metrics[k] != null ? Math.round((v - prev.metrics[k]) * 100) / 100 : null;
    return { weekStart: s.weekStart, label: weekRangeLabel(s.weekStart), hours: s.weekHours, planHours: s.planHours, buckets: s.buckets, metrics: s.metrics, deltas, review: reviewBy.get(s.weekStart) ?? null };
  });
}

export function emptyReview(): { reflection: string; mainOutcome: string; secondaryOutcomes: string[]; notDoing: string } {
  return { reflection: '', mainOutcome: '', secondaryOutcomes: ['', ''], notDoing: '' };
}

export function reviewToForm(r: WeeklyReviewRow | undefined) {
  return r ? { reflection: r.reflection, mainOutcome: r.mainOutcome, secondaryOutcomes: [r.secondaryOutcomes[0] ?? '', r.secondaryOutcomes[1] ?? ''], notDoing: r.notDoing } : emptyReview();
}

export function hasGoals(r: WeeklyReviewRow | undefined): boolean {
  return Boolean(r && (r.mainOutcome || r.secondaryOutcomes.some(Boolean) || r.notDoing));
}
