import type { CeoDecision, CeoExperiment, CeoOkr } from '../../types';

export const NOTE_TYPES = ['决定', '洞察', '待办', '风险', '想法', '引用'] as const;
export const NOTE_TAGS = ['公众号业务', '小红书业务', '示例产品', '营销', '定价', '产品', '自动化', '目标', '经营'] as const;
/** Optional link to your AI advisor chat (e.g. a Telegram bot). Set VITE_ADVISOR_URL to show the button. */
export const ADVISOR_URL = (import.meta.env.VITE_ADVISOR_URL ?? '').trim();

export type Tone = 'ok' | 'warn' | 'bad' | 'muted';

export function reviewLabel(d: Pick<CeoDecision, 'review' | 'daysToReview' | 'reviewDate' | 'status'>): { text: string; tone: Tone } {
  if (!d.reviewDate) return { text: d.status === '讨论中' ? '还没定复盘日期' : '没有复盘日期', tone: d.status === '已决定' || d.status === '验证中' ? 'warn' : 'muted' };
  if (d.review === 'overdue') {
    const n = d.daysToReview ?? 0;
    return { text: n === 0 ? `今天要复盘（${d.reviewDate}）` : `已过期 ${Math.abs(n)} 天（${d.reviewDate}）`, tone: 'bad' };
  }
  if (d.review === 'soon') return { text: `${d.daysToReview} 天后复盘（${d.reviewDate}）`, tone: 'warn' };
  return { text: d.reviewDate, tone: 'muted' };
}

export function staleLabel(d: Pick<CeoDecision, 'status' | 'idleDays'>): string | null {
  return d.status === '讨论中' && (d.idleDays ?? 0) >= 14 ? `讨论了 ${d.idleDays} 天没动` : null;
}

export function clampPct(n: number | null): number {
  if (n == null || Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function progressTone(pct: number | null, status: string | null): Tone {
  if (status === '达成') return 'ok';
  if (status === '放弃' || status === '未达成') return 'muted';
  if (pct == null) return 'muted';
  return pct >= 70 ? 'ok' : pct >= 30 ? 'warn' : 'bad';
}

export interface OkrGroup {
  objective: CeoOkr;
  keyResults: CeoOkr[];
  /** 没有 KR 或 KR 都没有数字 */
  progress: number | null;
}

/** 把 KR 挂到它的目标下面；没有所属目标的 KR 放到“未归类”里。 */
export function groupOkrs(items: CeoOkr[], opts: { includeExamples?: boolean; period?: string | null } = {}): { groups: OkrGroup[]; orphans: CeoOkr[] } {
  const visible = items.filter((i) => (opts.includeExamples ? true : !i.isExample) && (!opts.period || i.period === opts.period));
  const objectives = visible.filter((i) => i.level === '目标 O');
  const krs = visible.filter((i) => i.level === '关键结果 KR');
  const groups = objectives.map((o) => {
    const mine = krs.filter((k) => k.parent === o.id);
    const known = mine.map((k) => k.progress).filter((p): p is number => p != null);
    return { objective: o, keyResults: mine, progress: known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : o.progress };
  });
  const orphans = krs.filter((k) => !k.parent || !objectives.some((o) => o.id === k.parent));
  return { groups, orphans };
}

export function periodsOf(items: CeoOkr[]): string[] {
  return [...new Set(items.map((i) => i.period).filter((p): p is string => !!p))].sort().reverse();
}

export function experimentSummary(e: CeoExperiment): string {
  const parts = [e.baseline != null ? `基线 ${e.baseline}` : '', e.target != null ? `目标 ${e.target}` : '', e.result != null ? `结果 ${e.result}` : ''].filter(Boolean);
  return parts.length ? parts.join(' → ') : '还没有数字';
}

export function experimentPeriod(e: Pick<CeoExperiment, 'start' | 'end'>): string {
  if (!e.start) return '没定周期';
  return e.end ? `${e.start.slice(5)} ~ ${e.end.slice(5)}` : `${e.start.slice(5)} 起`;
}

export const NOTE_TYPE_TONE: Record<string, Tone> = { 决定: 'ok', 洞察: 'muted', 待办: 'warn', 风险: 'bad', 想法: 'muted', 引用: 'muted' };

export function statusTone(status: string | null): Tone {
  if (status === '验证中' || status === '已决定') return 'warn';
  if (status === '已复盘') return 'ok';
  return 'muted';
}
