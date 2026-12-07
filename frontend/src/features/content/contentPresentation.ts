import type { ContentArticle, ContentOverview, ContentTier } from '../../types';

export const TIER_TEXT: Record<ContentTier, string> = { hit: '爆款', good: '不错', normal: '一般', low: '偏低', new: '观察中' };

export type ArticleFilter = 'all' | 'hit' | 'cron' | 'unknown';
export type PeriodFilter = 0 | 30 | 90;
export type SortKey = 'readers' | 'date';

export const isFromJob = (a: ContentArticle) => a.source.confidence !== 'none' && a.source.key !== 'manual';

export function filterArticles(list: ContentArticle[], f: { kind: ArticleFilter; period: PeriodFilter }): ContentArticle[] {
  return list.filter((a) => {
    if (f.period > 0 && a.ageDays > f.period) return false;
    if (f.kind === 'hit') return a.tier === 'hit';
    if (f.kind === 'cron') return isFromJob(a);
    if (f.kind === 'unknown') return a.source.confidence === 'none';
    return true;
  });
}

export function sortArticles(list: ContentArticle[], key: SortKey): ContentArticle[] {
  const out = [...list];
  out.sort(key === 'readers' ? (a, b) => b.readUv - a.readUv || b.publishDate.localeCompare(a.publishDate) : (a, b) => b.publishDate.localeCompare(a.publishDate) || b.readUv - a.readUv);
  return out;
}

export function confidenceText(s: ContentArticle['source']): string {
  switch (s.confidence) {
    case 'high': return '标题对得上';
    case 'medium': return s.matchedTitle ? '标题有点像' : '按栏目名判断';
    case 'manual': return '你指定的';
    default: return '';
  }
}

export function sourceHint(s: ContentArticle['source']): string {
  if (s.confidence === 'none') return '没有找到标题相近的草稿，多半是你自己写的；可以手动指定来源';
  if (s.confidence === 'manual') return '你手动指定的来源';
  if (s.matchedTitle) return `匹配到的草稿：${s.matchedTitle}（相似度 ${s.score ?? '—'}）`;
  return '标题的栏目前缀（如“K8S工具推荐”）对应这个任务';
}

export function fmtReaders(n: number): string {
  return n.toLocaleString('zh-CN');
}

/** 用一两句人话说明：爆款线、哪些来源出爆款、哪些来源一直不行、多少篇没识别来源 */
export function contentInsights(o: ContentOverview): string[] {
  const out: string[] = [];
  if (o.totals.articles === 0) return out;
  if (o.thresholds.sample < 5) return ['成熟文章（发表满 7 天）还不到 5 篇，暂时不判断爆款。'];
  out.push(`爆款线是 ${fmtReaders(o.thresholds.hit)} 人（成熟文章阅读人数中位数 ${fmtReaders(o.thresholds.median)} 的 2 倍），目前有 ${o.totals.hits} 篇达标。`);
  const known = o.sources.filter((s) => s.key !== 'unknown');
  const hitters = known.filter((s) => s.hits > 0).sort((a, b) => b.hits - a.hits || (b.avgReaders ?? 0) - (a.avgReaders ?? 0)).slice(0, 2);
  if (hitters.length) {
    out.push(`出爆款的来源：${hitters.map((s) => `「${s.label}」${s.hits} 篇${s.matureCount >= 3 ? `（占它成熟文章的 ${s.hitRate}%）` : '（样本还少）'}`).join('、')}。`);
  }
  const weak = known.filter((s) => s.matureCount >= 3 && s.hits === 0 && (s.avgReaders ?? 0) < o.thresholds.median);
  if (weak.length) {
    out.push(`${weak.map((s) => `「${s.label}」已有 ${s.matureCount} 篇成熟文章，没有一篇爆款，平均 ${fmtReaders(s.avgReaders ?? 0)} 人`).join('；')}，低于中位数。`);
  }
  if (o.totals.unattributed > 0 && o.totals.unattributed / o.totals.articles >= 0.4) {
    out.push(`${o.totals.unattributed} 篇没识别出来源，多半是你自己写的（比如工作总结）；如果其中有出自定时任务的，可以在下面手动指定。`);
  }
  return out;
}
