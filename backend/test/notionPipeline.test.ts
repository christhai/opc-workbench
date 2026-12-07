import { describe, it, expect } from 'vitest';
import {
  NotionPipelineService,
  buildPipeline,
  repeatedPhrases,
  toLite,
  type NotionConfig,
  type NotionPageLite,
} from '../src/services/notionPipeline';
import { buildPublishActivity, platformsOfJob } from '../src/plugins/openclaw/openclawConsole';

const DAY = 86_400_000;
const now = new Date(2026, 9, 27, 12).getTime();

const page = (over: Partial<NotionPageLite> & { daysAgo?: number }): NotionPageLite => {
  const created = new Date(now - (over.daysAgo ?? 0) * DAY).toISOString();
  return {
    id: over.id ?? Math.random().toString(36).slice(2),
    url: 'https://www.notion.so/x',
    title: over.title ?? '标题',
    category: over.category ?? '公众号选题雷达',
    status: over.status ?? 'Draft',
    tags: [],
    createdAt: created,
    editedAt: created,
    publishDate: over.publishDate ?? null,
    link: over.link ?? null,
    seoScore: null,
  };
};

describe('toLite', () => {
  it('maps Notion properties and never copies the brief/body', () => {
    const lite = toLite({
      id: 'p1', url: 'https://notion.so/p1', created_time: '2026-10-27T10:00:00.000Z', last_edited_time: '2026-10-27T11:00:00.000Z',
      properties: {
        Title: { type: 'title', title: [{ plain_text: '面试官问「接口设计」' }, { plain_text: '，怎么答？' }] },
        Category: { type: 'select', select: { name: '公众号选题雷达' } },
        Status: { type: 'status', status: { name: 'Draft' } },
        Tags: { type: 'multi_select', multi_select: [{ name: '效率工具' }] },
        'Publish Date': { type: 'date', date: { start: '2026-10-27' } },
        Link: { type: 'url', url: 'https://example.com/a' },
        'Content Brief': { type: 'rich_text', rich_text: [{ plain_text: 'SECRET-BRIEF' }] },
      },
    } as never);
    expect(lite).toMatchObject({ title: '面试官问「接口设计」，怎么答？', category: '公众号选题雷达', status: 'Draft', tags: ['效率工具'], link: 'https://example.com/a', publishDate: '2026-10-27' });
    expect(JSON.stringify(lite)).not.toContain('SECRET-BRIEF');
  });
});

describe('buildPipeline', () => {
  it('computes funnel, backlog, review queue, daily output and published list', () => {
    const pages = [
      page({ category: 'A', status: 'Draft', daysAgo: 0, title: '今天新稿' }),
      page({ category: 'A', status: 'Draft', daysAgo: 1 }),
      page({ category: 'A', status: 'Draft', daysAgo: 6, title: '积压旧稿' }),
      page({ category: 'B', status: 'Published', daysAgo: 8, publishDate: '2026-10-19', link: 'https://z.example/1', title: '已发' }),
      page({ category: 'B', status: 'Draft', daysAgo: 20 }),
    ];
    const o = buildPipeline(pages, { now, days: 14 });
    expect(o.totals).toMatchObject({ total: 5, draftBacklog: 4, staleDrafts: 2 });
    expect(o.totals.byStatus).toEqual({ Draft: 4, Published: 1 });
    expect(o.totals.publishedRate).toBeCloseTo(0.2);
    expect(o.funnel[0]).toMatchObject({ category: 'A', total: 3, counts: { Draft: 3 } });
    expect(o.review.map((r) => r.title)).toContain('今天新稿');
    expect(o.review.every((r) => r.ageDays <= 2)).toBe(true);
    expect(o.stale[0].ageDays).toBeGreaterThanOrEqual(o.stale[1].ageDays);
    expect(o.daily).toHaveLength(14);
    expect(o.daily[13].total).toBe(1);
    expect(o.published[0]).toMatchObject({ title: '已发', link: 'https://z.example/1' });
    expect(o.dailyCategories).toContain('A');
  });

  it('detects repeated title phrases', () => {
    const titles = [
      '面试官问「接口超时怎么配」，为什么大多数人只答了第一步？',
      '面试官问「缓存穿透」，为什么大多数人只答了第一步？',
      '面试官问「限流怎么做」，为什么大多数人只答了第一步？',
      '一个完全不同的标题用于对照',
    ];
    const rep = repeatedPhrases(titles);
    expect(rep[0].count).toBe(3);
    expect(rep[0].phrase).toContain('大多数人只答了');
  });
});

describe('NotionPipelineService', () => {
  const cfg = (token: string | null): NotionConfig => ({ token, dataSourceId: 'ds', version: '2025-09-03', maxPages: 500 });
  const raw = (id: string) => ({
    id, url: `https://notion.so/${id}`, created_time: new Date(now).toISOString(), last_edited_time: new Date(now).toISOString(),
    properties: { Title: { type: 'title', title: [{ plain_text: id }] }, Status: { type: 'status', status: { name: 'Draft' } }, Category: { type: 'select', select: { name: 'C' } } },
  });

  it('reports not configured without a token and never calls Notion', async () => {
    let called = false;
    const svc = new NotionPipelineService(cfg(null), 0, (async () => { called = true; return new Response('{}'); }) as typeof fetch);
    const o = await svc.getOverview();
    expect(called).toBe(false);
    expect(o.source).toMatchObject({ configured: false, ok: false });
  });

  it('paginates, sends only a query and falls back to cache on failure', async () => {
    const calls: Array<{ url: string; body: string; auth: string | null }> = [];
    let fail = false;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body), auth: new Headers(init.headers).get('Authorization') });
      if (fail) return new Response('{}', { status: 500 });
      const first = !String(init.body).includes('start_cursor');
      return new Response(JSON.stringify(first ? { results: [raw('a'), raw('b')], has_more: true, next_cursor: 'c1' } : { results: [raw('c')], has_more: false }));
    }) as unknown as typeof fetch;
    const svc = new NotionPipelineService(cfg('tok'), 0, fetchImpl);
    const o = await svc.getOverview();
    expect(o.source).toMatchObject({ ok: true, total: 3 });
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.url.endsWith('/data_sources/ds/query'))).toBe(true);
    expect(calls[0].auth).toBe('Bearer tok');
    fail = true;
    const stale = await svc.getOverview(true);
    expect(stale.source.ok).toBe(false);
    expect(stale.source.total).toBe(3);
    expect(stale.source.error).toContain('缓存');
  });
});

describe('publish activity', () => {
  it('maps job names to platforms, ignoring non-publishing jobs', () => {
    expect(platformsOfJob('工具推荐初稿→知识星球+自建社区自动发布')).toEqual(['私域社群', '自建社区']);
    expect(platformsOfJob('每日一题截图→知乎发布-8AM北京')).toEqual(['知乎']);
    expect(platformsOfJob('每日一题截图→B站视频投稿-8AM北京')).toEqual(['B站']);
    expect(platformsOfJob('每日一题截图→今日头条发布-8:30AM北京')).toEqual(['今日头条']);
    expect(platformsOfJob('科技行业热点初稿→今日头条自动发布-北京07:40')).toEqual(['今日头条']);
    expect(platformsOfJob('小红书AI行业热点扫描日报-7AM')).toEqual([]);
    expect(platformsOfJob('公众号选题雷达+初稿 - 每隔一天11AM')).toEqual([]);
  });

  it('counts per-day ok/failed and the streak', () => {
    const jobs = [{ job_id: 'z', name: '每日一题截图→知乎发布', enabled: 1 }];
    const run = (daysAgo: number, status: string) => ({ job_id: 'z', ts: now - daysAgo * DAY, run_at_ms: now - daysAgo * DAY, status });
    const out = buildPublishActivity(jobs, [run(0, 'ok'), run(1, 'ok'), run(2, 'error'), run(3, 'ok')], { now, days: 5 });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ platform: '知乎', okTotal: 3, failedTotal: 1, streakDays: 2, enabledJobs: 1 });
    expect(out[0].cells).toHaveLength(5);
  });
});
