import { describe, it, expect } from 'vitest';
import type { ContentArticle, ContentOverview, ContentSourceStat } from '../../types';
import { confidenceText, contentInsights, filterArticles, isFromJob, sortArticles, sourceHint } from './contentPresentation';

const a = (over: Partial<ContentArticle> & { msgId: number }): ContentArticle => ({
  itemIdx: 1, title: `t${over.msgId}`, publishDate: '2026-10-01', readUv: 100, daily: [], dailyEnd: null, link: null, ageDays: 28, tier: 'normal', gained: null, early3: null,
  source: { key: 'unknown', label: '未识别', confidence: 'none', matchedTitle: null, score: null }, ...over,
});
const job = (key = 'tools', confidence: 'high' | 'medium' | 'manual' = 'high') => ({ key, label: key, confidence, matchedTitle: null, score: null });

describe('filters and sorting', () => {
  const list = [
    a({ msgId: 1, readUv: 900, tier: 'hit', ageDays: 10, source: job('gzh-radar'), publishDate: '2026-10-19' }),
    a({ msgId: 2, readUv: 300, ageDays: 60, publishDate: '2026-08-30' }),
    a({ msgId: 3, readUv: 500, tier: 'good', ageDays: 120, source: job('manual', 'manual'), publishDate: '2026-07-01' }),
    a({ msgId: 4, readUv: 500, ageDays: 5, publishDate: '2026-10-24', tier: 'new', source: job('tools', 'medium') }),
  ];
  it('filters by kind and period', () => {
    expect(filterArticles(list, { kind: 'all', period: 0 }).map((x) => x.msgId)).toEqual([1, 2, 3, 4]);
    expect(filterArticles(list, { kind: 'hit', period: 0 }).map((x) => x.msgId)).toEqual([1]);
    expect(filterArticles(list, { kind: 'cron', period: 0 }).map((x) => x.msgId)).toEqual([1, 4]);
    expect(filterArticles(list, { kind: 'unknown', period: 0 }).map((x) => x.msgId)).toEqual([2]);
    expect(filterArticles(list, { kind: 'all', period: 30 }).map((x) => x.msgId)).toEqual([1, 4]);
    expect(filterArticles(list, { kind: 'all', period: 90 }).map((x) => x.msgId)).toEqual([1, 2, 4]);
    expect(isFromJob(list[2])).toBe(false);
  });
  it('sorts by readers (ties: newer first) or by date', () => {
    expect(sortArticles(list, 'readers').map((x) => x.msgId)).toEqual([1, 4, 3, 2]);
    expect(sortArticles(list, 'date').map((x) => x.msgId)).toEqual([4, 1, 2, 3]);
  });
  it('explains how a source was decided', () => {
    expect(confidenceText(job('tools', 'high'))).toBe('标题对得上');
    expect(confidenceText(job('tools', 'medium'))).toBe('按栏目名判断');
    expect(confidenceText({ ...job('tools', 'medium'), matchedTitle: 'x' })).toBe('标题有点像');
    expect(confidenceText(job('manual', 'manual'))).toBe('你指定的');
    expect(confidenceText(list[1].source)).toBe('');
    expect(sourceHint(list[1].source)).toContain('多半是你自己写的');
    expect(sourceHint({ ...job('kube-today'), matchedTitle: '集群真的满了吗', score: 0.92 })).toBe('匹配到的草稿：集群真的满了吗（相似度 0.92）');
    expect(sourceHint(job('tools', 'medium'))).toContain('栏目前缀');
  });
});

describe('contentInsights', () => {
  const stat = (over: Partial<ContentSourceStat> & { key: string }): ContentSourceStat => ({ label: over.key, jobs: [], count: 5, matureCount: 5, avgReaders: 400, medianReaders: 400, hits: 0, hitRate: 0, best: null, ...over });
  const overview = (over: Partial<ContentOverview>): ContentOverview => ({
    generatedAt: '', fetchedAt: null, today: '2026-10-29', source: { ok: true, articles: 25 }, thresholds: { median: 418, hit: 836, good: 523, low: 209, sample: 23 },
    totals: { articles: 25, hits: 7, readersTotal: 24218, attributed: 12, unattributed: 13 }, sources: [], articles: [], sourceOptions: [], notion: { ok: true }, ...over,
  });
  it('says what the hit line is, who produces hits, who never does, and how many are unidentified', () => {
    const o = overview({ sources: [stat({ key: 'tools', label: '效率工具推荐', hits: 3, hitRate: 60 }), stat({ key: 'gzh-radar', label: '公众号选题雷达+初稿', hits: 1, matureCount: 1, hitRate: 100 }), stat({ key: 'kube-today', label: '每日选题+初稿', matureCount: 4, avgReaders: 370 }), stat({ key: 'unknown' })] });
    const t = contentInsights(o);
    expect(t[0]).toContain('836');
    expect(t[0]).toContain('7 篇');
    expect(t[1]).toContain('「效率工具推荐」3 篇（占它成熟文章的 60%）');
    expect(t[1]).toContain('「公众号选题雷达+初稿」1 篇（样本还少）');
    expect(t[2]).toContain('「每日选题+初稿」已有 4 篇成熟文章，没有一篇爆款，平均 370 人');
    expect(t[3]).toContain('13 篇没识别出来源');
  });
  it('stays quiet with no data and does not judge with a tiny sample', () => {
    expect(contentInsights(overview({ totals: { articles: 0, hits: 0, readersTotal: 0, attributed: 0, unattributed: 0 } }))).toEqual([]);
    expect(contentInsights(overview({ thresholds: { median: 0, hit: 0, good: 0, low: 0, sample: 3 } }))[0]).toContain('不到 5 篇');
  });
});
