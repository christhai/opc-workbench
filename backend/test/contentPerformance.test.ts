import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MetricsError } from '../src/services/businessMetrics';
import {
  ContentPerformanceService,
  ContentPerformanceStore,
  attributeArticle,
  buildOverview,
  earlyReaders,
  normalizeTitle,
  parseAnalysisItem,
  parseTendency,
  thresholdsFor,
  tierOf,
  titleSimilarity,
  type WechatArticle,
} from '../src/services/contentPerformance';
import type { NotionPageLite } from '../src/services/notionPipeline';
import { WorkLogStore } from '../src/services/workLog';

const now = new Date(2026, 9, 29, 12).getTime();
const art = (over: Partial<WechatArticle> & { msgId: number }): WechatArticle => ({ itemIdx: 1, title: `文章 ${over.msgId}`, publishDate: '2026-09-01', readUv: 400, daily: [], dailyEnd: null, link: null, ...over });
const page = (title: string, category: string, createdAt: string): Pick<NotionPageLite, 'title' | 'category' | 'createdAt'> => ({ title, category, createdAt });

describe('parsing the 内容分析 response', () => {
  it('keeps the daily numbers oldest → newest and the end date', () => {
    expect(parseTendency('20261029_0,0,396,38,7')).toEqual({ daily: [0, 0, 396, 38, 7], end: '2026-10-29' });
    expect(parseTendency('bad')).toEqual({ daily: [], end: null });
    expect(parseTendency(undefined)).toEqual({ daily: [], end: null });
  });

  it('turns one list item into an article and rejects incomplete ones', () => {
    expect(parseAnalysisItem({ ref_date: '2026/09/22', title: ' K8S 官方开始推 KYAML ', msg_id: 2247486837, item_idx: 1, total_read_uv: 6255, tendency_list: '20261029_5,4' })).toEqual({
      msgId: 2247486837, itemIdx: 1, title: 'K8S 官方开始推 KYAML', publishDate: '2026-09-22', readUv: 6255, daily: [5, 4], dailyEnd: '2026-10-29', link: null,
    });
    expect(parseAnalysisItem({ title: 'x', msg_id: 1, total_read_uv: 3, ref_date: '22/09/2026' })).toBeNull();
    expect(parseAnalysisItem({ title: 'x', msg_id: 1, ref_date: '2026/09/22' })).toBeNull();
  });

  it('counts the first three days after publishing when the window still covers them', () => {
    const a = { publishDate: '2026-10-23', dailyEnd: '2026-10-29', daily: [...Array(23).fill(0), 378, 121, 7, 14, 122, 118, 70] };
    expect(earlyReaders(a)).toBe(378 + 121 + 7);
    expect(earlyReaders({ publishDate: '2026-10-28', dailyEnd: '2026-10-29', daily: [1, 2] })).toBeNull();
    expect(earlyReaders({ publishDate: '2026-08-01', dailyEnd: '2026-10-29', daily: [1, 2, 3] })).toBeNull();
    expect(earlyReaders({ publishDate: '2026-10-01', dailyEnd: null, daily: [] })).toBeNull();
  });
});

describe('title matching', () => {
  it('ignores punctuation, spacing and K8s/K8S spelling', () => {
    expect(normalizeTitle('K8S 官方：开始推 KYAML！')).toBe('k8s官方开始推kyaml');
    expect(titleSimilarity('K8S 官方开始推 KYAML：写 YAML 不用再靠数空格了', 'K8s 官方开始推 KYAML：写 YAML 不用再靠数空格了')).toBe(1);
    expect(titleSimilarity('从 NGINX Ingress 到 Envoy Gateway', '从 Ingress 到 Gateway API')).toBeLessThan(0.62);
    expect(titleSimilarity('', 'abc')).toBe(0);
  });

  const pages = [
    page('一篇关于产品发布的深度文章', '选题雷达', '2026-09-19T09:01:00.000Z'),
    page('如何把订阅用户增长到一千', '每周精选', '2026-09-17T09:00:00.000Z'),
    page('无关的草稿', '每日速递', '2026-09-20T09:00:00.000Z'),
    page('不在映射里的类别', '随笔', '2026-09-21T09:00:00.000Z'),
  ];

  it('attributes an almost identical title to the job that created the draft', () => {
    expect(attributeArticle({ title: '一篇关于产品发布的深度文章', publishDate: '2026-09-22' }, pages)).toEqual({
      sourceKey: 'radar', confidence: 'high', matchedTitle: '一篇关于产品发布的深度文章', score: 1,
    });
  });

  it('matches a draft from another mapped category too', () => {
    const r = attributeArticle({ title: '如何把订阅用户增长到一千', publishDate: '2026-09-18' }, pages);
    expect(r).toMatchObject({ sourceKey: 'weekly', confidence: 'high' });
  });

  it('leaves articles with no matching draft unidentified', () => {
    expect(attributeArticle({ title: '一篇完全不相关的标题', publishDate: '2026-09-16' }, pages)).toBeNull();
    expect(attributeArticle({ title: '一篇关于产品发布的深度文章', publishDate: '2026-12-01' }, pages)).toBeNull();
    expect(attributeArticle({ title: '一篇关于产品发布的深度文章', publishDate: '2026-09-10' }, pages)).toBeNull();
    expect(attributeArticle({ title: '另一篇不相关的文章', publishDate: '2026-09-22' }, pages)).toBeNull();
  });
});

describe('hit detection', () => {
  const today = '2026-10-29';
  const mature = [100, 200, 300, 400, 500, 600, 700].map((n, i) => art({ msgId: i + 1, readUv: n, publishDate: '2026-09-01' }));

  it('uses the median of mature articles; hit = 2×, good = 1.25×, low = 0.5×', () => {
    const th = thresholdsFor([...mature, art({ msgId: 99, readUv: 5000, publishDate: '2026-10-28' })], today);
    expect(th).toEqual({ median: 400, hit: 800, good: 500, low: 200, sample: 7 });
    expect(tierOf(art({ msgId: 1, readUv: 900 }), th, today)).toBe('hit');
    expect(tierOf(art({ msgId: 1, readUv: 600 }), th, today)).toBe('good');
    expect(tierOf(art({ msgId: 1, readUv: 450 }), th, today)).toBe('normal');
    expect(tierOf(art({ msgId: 1, readUv: 150 }), th, today)).toBe('low');
    expect(tierOf(art({ msgId: 1, readUv: 5000, publishDate: '2026-10-28' }), th, today)).toBe('new');
  });

  it('does not label anything as a hit or low when there are too few mature articles', () => {
    const th = thresholdsFor(mature.slice(0, 3), today);
    expect(tierOf(art({ msgId: 1, readUv: 9999 }), th, today)).toBe('normal');
  });
});

describe('overview', () => {
  const pages = [page('一篇关于产品发布的深度文章', '选题雷达', '2026-09-19T09:01:00.000Z')];
  const articles = [
    art({ msgId: 1, title: '一篇关于产品发布的深度文章', readUv: 6255, publishDate: '2026-09-22' }),
    ...[200, 300, 400, 500, 600, 700].map((n, i) => art({ msgId: 10 + i, title: `手写文章 ${i}`, readUv: n, publishDate: '2026-09-02' })),
    art({ msgId: 50, title: '如何把订阅用户增长到一千', readUv: 441, publishDate: '2026-10-27' }),
  ];

  it('flags hits, attributes sources, groups per job and counts unidentified articles', () => {
    const o = buildOverview({ articles, previous: new Map([['1:1', 6200]]), pages: [...pages, page('如何把订阅用户增长到一千', '每周精选', '2026-10-20T09:00:00.000Z')], overrides: new Map(), fetchedAt: '2026-10-29T10:00:00.000Z', now, notion: { ok: true } });
    expect(o.articles[0]).toMatchObject({ msgId: 1, tier: 'hit', gained: 55, source: { key: 'radar', confidence: 'high' } });
    expect(o.articles.find((a) => a.msgId === 50)).toMatchObject({ tier: 'new', source: { key: 'weekly', confidence: 'high' }, gained: null });
    expect(o.totals).toMatchObject({ articles: 8, hits: 1, attributed: 2, unattributed: 6 });
    const radar = o.sources.find((s) => s.key === 'radar')!;
    expect(radar).toMatchObject({ count: 1, hits: 1, hitRate: 100, avgReaders: 6255 });
    const unknown = o.sources.find((s) => s.key === 'unknown')!;
    expect(unknown).toMatchObject({ label: '未识别来源', count: 6, hits: 0, avgReaders: 450 });
    expect(o.sources[0].key).toBe('radar');
    expect(o.sourceOptions.map((s) => s.key)).toContain('manual');
  });

  it('a manual source overrides the automatic guess', () => {
    const o = buildOverview({ articles, previous: new Map(), pages: [...pages, page('如何把订阅用户增长到一千', '每周精选', '2026-10-20T09:00:00.000Z')], overrides: new Map([['10:1', 'manual'], ['1:1', 'weekly']]), fetchedAt: null, now, notion: { ok: true } });
    expect(o.articles.find((a) => a.msgId === 10)!.source).toMatchObject({ key: 'manual', confidence: 'manual', label: '我自己写的 / 其他' });
    expect(o.articles.find((a) => a.msgId === 1)!.source).toMatchObject({ key: 'weekly', confidence: 'manual' });
  });
});

describe('store and service', () => {
  let dir: string;
  let workStore: WorkLogStore;
  let store: ContentPerformanceStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'content-'));
    workStore = new WorkLogStore(join(dir, 'w.sqlite'));
    store = new ContentPerformanceStore(workStore);
  });
  afterEach(() => {
    workStore.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps daily snapshots, returns the latest plus the previous reading, and stores manual sources', () => {
    const day1 = new Date(2026, 9, 28, 12).getTime();
    store.save([art({ msgId: 1, readUv: 100, daily: [1, 2], dailyEnd: '2026-10-28' })], day1);
    store.save([art({ msgId: 1, readUv: 130, daily: [1, 2, 3], dailyEnd: '2026-10-29', link: 'https://mp.weixin.qq.com/s/x' })], now);
    store.save([art({ msgId: 1, readUv: 140, daily: [1, 2, 3], dailyEnd: '2026-10-29' })], now);
    const l = store.latest();
    expect(l.articles).toHaveLength(1);
    expect(l.articles[0]).toMatchObject({ msgId: 1, readUv: 140, daily: [1, 2, 3], dailyEnd: '2026-10-29' });
    expect(l.previous.get('1:1')).toBe(100);
    store.setSource(1, 1, 'weekly');
    expect([...store.overrides()]).toEqual([['1:1', 'weekly']]);
    store.setSource(1, 1, null);
    expect(store.overrides().size).toBe(0);
  });

  it('reads the back office when there is no data or it is stale, and keeps showing old data with the reason when reading fails', async () => {
    let calls = 0;
    let fail = false;
    const svc = new ContentPerformanceService({
      store,
      collect: async () => {
        calls += 1;
        if (fail) throw new MetricsError('WECHAT_NOT_LOGGED_IN', '公众号后台未登录');
        return [art({ msgId: 1, readUv: 100 + calls })];
      },
      fetchPages: async () => [],
    });
    const a = await svc.getOverview({ now });
    expect(calls).toBe(1);
    expect(a.articles[0].readUv).toBe(101);
    await svc.getOverview({ now: now + 3_600_000 });
    expect(calls).toBe(1);
    const b = await svc.getOverview({ now: now + 3_600_000, refresh: true });
    expect(calls).toBe(2);
    expect(b.articles[0].readUv).toBe(102);
    fail = true;
    const c = await svc.getOverview({ now: now + 26 * 3_600_000 });
    expect(calls).toBe(3);
    expect(c.articles[0].readUv).toBe(102);
    expect(c.source).toMatchObject({ ok: false, error: '公众号后台未登录' });
  });

  it('validates manual sources', () => {
    const svc = new ContentPerformanceService({ store });
    expect(() => svc.setSource(1, 1, 'nope')).toThrow(/来源任务/);
    expect(() => svc.setSource('x', 1, 'weekly')).toThrow(/文章 id/);
    svc.setSource(5, 1, 'weekly');
    expect(store.overrides().get('5:1')).toBe('weekly');
    svc.setSource(5, 1, null);
    expect(store.overrides().size).toBe(0);
  });
});
