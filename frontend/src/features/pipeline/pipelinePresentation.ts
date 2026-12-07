import type { PipelineOverview } from '../../types';

export const STATUS_ORDER = ['Idea', 'Draft', 'In Review', 'Scheduled', 'Published'] as const;

export const STATUS_LABEL: Record<string, string> = {
  Idea: '想法',
  Draft: '草稿',
  'In Review': '审核中',
  Scheduled: '已排期',
  Published: '已发布',
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

export function statusSegments(counts: Record<string, number>): Array<{ status: string; count: number; pct: number }> {
  const total = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
  const known = STATUS_ORDER.filter((s) => counts[s]).map((s) => ({ status: s as string, count: counts[s], pct: (counts[s] / total) * 100 }));
  const others = Object.keys(counts)
    .filter((s) => !(STATUS_ORDER as readonly string[]).includes(s))
    .map((s) => ({ status: s, count: counts[s], pct: (counts[s] / total) * 100 }));
  return [...known, ...others];
}

export function formatPct(rate: number | null, digits = 0): string {
  return rate == null ? '—' : `${(rate * 100).toFixed(digits)}%`;
}

export type InsightLevel = 'ok' | 'warn' | 'bad';

/** One-line takeaway for the top of the page. */
export function buildInsight(p: Pick<PipelineOverview, 'totals' | 'review'>): { level: InsightLevel; text: string } {
  const { totals, review } = p;
  if (totals.total === 0) return { level: 'warn', text: 'Notion 里还没有稿件。' };
  if (totals.draftBacklog >= 50 || totals.staleDrafts >= 30) {
    return {
      level: 'bad',
      text: `草稿积压 ${totals.draftBacklog} 篇，其中 ${totals.staleDrafts} 篇超过 3 天没处理，已发布仅 ${formatPct(totals.publishedRate)}。产出远大于消化：建议先清理旧稿（发布或归档），并让选题任务暂停或限量，再谈提高产量。`,
    };
  }
  if (totals.draftBacklog >= 20) {
    return { level: 'warn', text: `草稿积压 ${totals.draftBacklog} 篇，今天有 ${review.length} 篇新稿待审核，注意别继续堆积。` };
  }
  return { level: 'ok', text: `草稿 ${totals.draftBacklog} 篇，今天有 ${review.length} 篇新稿待审核，节奏正常。` };
}

export function ageLabel(days: number): string {
  if (days <= 0) return '今天';
  return `${days} 天前`;
}

export function sparkHeights(values: number[], maxPx = 56): number[] {
  const max = Math.max(1, ...values);
  return values.map((v) => (v === 0 ? 2 : Math.max(6, Math.round((v / max) * maxPx))));
}
