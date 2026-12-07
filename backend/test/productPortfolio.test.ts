import { describe, it, expect } from 'vitest';
import {
  ProductPortfolioService,
  analyzeHtml,
  buildActions,
  buildTaskStats,
  classifyTask,
  countSitemapUrls,
  isAutoDraft,
  toTask,
  type SiteConfig,
  type TaskLite,
} from '../src/services/productPortfolio';
import type { NotionConfig } from '../src/services/notionPipeline';

const DAY = 86_400_000;
const now = Date.parse('2026-10-27T12:00:00Z');

const task = (over: Partial<TaskLite> & { editedDaysAgo?: number }): TaskLite => ({
  id: over.id ?? Math.random().toString(36).slice(2),
  url: 'https://notion.so/x',
  name: over.name ?? 'task',
  status: over.status ?? 'TO DO',
  type: over.type ?? null,
  priority: over.priority ?? null,
  catalog: over.catalog ?? null,
  subCatalog: null,
  tags: over.tags ?? [],
  sprints: over.sprints ?? [],
  hasDue: over.hasDue ?? false,
  due: over.due ?? null,
  hasEpic: false,
  createdAt: new Date(now - 60 * DAY).toISOString(),
  editedAt: new Date(now - (over.editedDaysAgo ?? 1) * DAY).toISOString(),
});

describe('classification', () => {
  it('maps catalog values to product lines, honors NOTION_CATALOG_MAP and spots auto drafts', () => {
    expect(classifyTask(task({ catalog: '公众号业务' }))).toBe('content');
    expect(classifyTask(task({ catalog: '小红书业务' }))).toBe('xhs');
    expect(classifyTask(task({ catalog: '示例产品' }))).toBe('demo');
    expect(classifyTask(task({ catalog: '我的博客' }), { 公众号业务: 'content', 我的博客: 'demo' })).toBe('demo');
    expect(classifyTask(task({ catalog: '文章输出' }))).toBe('other');
    expect(classifyTask(task({ catalog: '不在映射里的类别' }))).toBe('other');
    expect(classifyTask(task({}))).toBe('other');
    expect(isAutoDraft(task({ catalog: '文章输出' }))).toBe(true);
    expect(isAutoDraft(task({ catalog: '公众号业务' }))).toBe(false);
  });

  it('maps a raw Notion page without leaking other properties', () => {
    const t = toTask({
      id: 'p', url: 'u', created_time: '2026-10-01T00:00:00Z', last_edited_time: '2026-10-02T00:00:00Z',
      properties: {
        Name: { type: 'title', title: [{ plain_text: '【OKR3】示例产品 SEO' }] },
        Status: { type: 'status', status: { name: 'Doing' } },
        Catalog: { type: 'select', select: { name: '示例产品' } },
        Tag: { type: 'multi_select', multi_select: [{ name: '示例标签' }] },
        'Due date': { type: 'date', date: null },
        Assign: { type: 'people', people: [{ name: 'SECRET-PERSON' }] },
        Attachments: { type: 'files', files: [{ name: 'SECRET-FILE' }] },
      },
    } as never);
    expect(t).toMatchObject({ name: '【OKR3】示例产品 SEO', status: 'Doing', catalog: '示例产品', tags: ['示例标签'], hasDue: false });
    expect(JSON.stringify(t)).not.toContain('SECRET');
  });
});

describe('buildTaskStats', () => {
  it('groups tasks under the xhs product line and hides archived epics', () => {
    const tasks = [
      task({ catalog: '小红书业务', name: 'Epic: 小红书增长', type: 'Epic', status: 'Doing' }),
      task({ catalog: '小红书业务', name: 'Epic 4: 重复的', type: 'Epic', status: 'Archived' }),
      task({ catalog: '小红书业务', name: '第 1 周发布', status: 'TO DO' }),
      task({ catalog: '小红书业务', name: '老任务', status: 'Done', editedDaysAgo: 100 }),
    ];
    const a = buildTaskStats(tasks, { now }).products.find((p) => p.product === 'xhs')!;
    expect(a.byStatus).toEqual({ Doing: 1, Archived: 1, 'TO DO': 1, Done: 1 });
    expect(a.open).toBe(2);
    expect(a.okr.map((o) => o.name)).toEqual(['Epic: 小红书增长']);
  });

  it('excludes auto drafts, counts statuses and hygiene', () => {
    const tasks = [
      task({ catalog: '示例产品', status: 'Doing', name: '解决搜索引擎无法收录', editedDaysAgo: 2 }),
      task({ catalog: '示例产品', status: 'Doing', name: 'old doing', editedDaysAgo: 30 }),
      task({ catalog: '示例产品', status: 'Done', editedDaysAgo: 5 }),
      task({ catalog: '示例产品', status: 'Done', editedDaysAgo: 60 }),
      task({ catalog: '小红书业务', status: 'TO DO', priority: 'High', hasDue: true, sprints: ['26Q4'] }),
      task({ catalog: '小红书业务', name: '【OKR3】示例网站 SEO', status: 'Doing' }),
      task({ catalog: '文章输出', status: 'TO DO' }),
      task({ catalog: '文章输出', status: 'TO DO' }),
    ];
    const { products, hygiene } = buildTaskStats(tasks, { now, staleDoingDays: 14 });
    const k = products.find((p) => p.product === 'demo')!;
    expect(k).toMatchObject({ open: 2, done30d: 1, staleDoing: 1 });
    expect(k.doing[0].name).toBe('解决搜索引擎无法收录');
    const d = products.find((p) => p.product === 'xhs')!;
    expect(d.open).toBe(2);
    expect(d.okr.map((o) => o.name)).toContain('【OKR3】示例网站 SEO');
    expect(hygiene).toMatchObject({ realTasks: 6, autoDrafts: 2, openReal: 4, doing: 3, staleDoing: 1 });
    expect(hygiene.withoutPriorityPct).toBe(75);
    expect(hygiene.withoutDuePct).toBe(75);
  });
});

describe('site helpers', () => {
  it('analyzes html and sitemaps', () => {
    const empty = analyzeHtml('<html><head><title>X &amp; Y</title><meta name="description" content="d"><link rel="canonical" href="/"></head><body><div id="root"></div><script>var a=1</script></body></html>');
    expect(empty).toMatchObject({ title: 'X & Y', hasDescription: true, hasCanonical: true, bodyTextChars: 0 });
    const full = analyzeHtml(`<html><head><title>t</title></head><body><h1>Hello</h1><p>${'word '.repeat(100)}</p></body></html>`);
    expect(full.bodyTextChars).toBeGreaterThan(300);
    expect(full.hasDescription).toBe(false);
    expect(countSitemapUrls('<urlset><url><loc>a</loc></url><url><loc>b</loc></url></urlset>')).toBe(2);
  });
});

describe('buildActions', () => {
  const site = (over: object) => ({ id: 'norsk', name: 'Norsk', url: 'u', product: 'demo' as const, reachable: true, status: 200, ms: 300, title: 't', hasDescription: true, hasCanonical: true, bodyTextChars: 500, prerendered: true, robotsOk: true, sitemapUrls: 1, ...over });
  const repo = (over: object) => ({ siteId: 'norsk', name: 'Norsk', exists: true, branch: 'main', lastCommitDate: '2026-10-15', lastCommitSubject: 's', commits7d: 0, commits30d: 3, unpushed: 4, dirtyFiles: 1, localSitemapUrls: 10, ...over });

  it('flags unpushed work and thin live sitemaps first', () => {
    const acts = buildActions({
      sites: [site({}), site({ id: 'demo2', name: 'Demo2', product: 'demo', prerendered: false })],
      repos: [repo({}), repo({ siteId: 'demo2', name: 'Demo2', unpushed: 7, localSitemapUrls: 11 })],
      hygiene: { realTasks: 97, autoDrafts: 172, archived: 5, openReal: 60, withoutDuePct: 100, withoutPriorityPct: 95, withoutSprintPct: 90, doing: 12, review: 8, staleDoing: 3 },
      contentBacklog: { draftBacklog: 127, staleDrafts: 119 },
      agentSuccess: [{ id: 'ops', successRate7d: 0.6 }, { id: 'life', successRate7d: 0.95 }],
    });
    expect(acts[0].id).toBe('push-unpushed');
    expect(acts[0].title).toContain('11 个');
    const ids = acts.map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(['sitemap-norsk', 'spa-demo2', 'board-drafts', 'board-hygiene', 'board-wip', 'board-stale', 'content-backlog', 'agent-ops']));
    expect(ids).not.toContain('agent-life');
    const sev = acts.map((a) => a.severity);
    expect(sev.indexOf('medium')).toBeGreaterThan(sev.lastIndexOf('high'));
  });

  it('flags a paid community where most members have expired', () => {
    const base = { sites: [], repos: [], hygiene: null };
    const hit = buildActions({ ...base, membership: { valid: 15, expired: 63, renewIncome: 321.43, totalIncome: 6123.45 } });
    expect(hit.map((a) => a.id)).toEqual(['membership-renewal']);
    expect(hit[0]).toMatchObject({ product: 'content', severity: 'medium' });
    expect(hit[0].title).toContain('78 人里只有 15 人');
    expect(hit[0].title).toContain('5%');
    expect(buildActions({ ...base, membership: { valid: 15, expired: 63, renewIncome: null, totalIncome: null } })[0].title).not.toContain('续期收入');
    expect(buildActions({ ...base, membership: { valid: 60, expired: 18, renewIncome: 1, totalIncome: 2 } })).toEqual([]);
    expect(buildActions({ ...base, membership: { valid: 10, expired: 15, renewIncome: 1, totalIncome: 2 } })).toEqual([]);
    expect(buildActions({ ...base, membership: { valid: null, expired: 63, renewIncome: 1, totalIncome: 2 } })).toEqual([]);
    expect(buildActions({ ...base, membership: null })).toEqual([]);
  });

  it('is quiet when everything is healthy', () => {
    const acts = buildActions({ sites: [site({ sitemapUrls: 50 })], repos: [repo({ unpushed: 0, localSitemapUrls: 50 })], hygiene: { realTasks: 10, autoDrafts: 0, archived: 0, openReal: 5, withoutDuePct: 0, withoutPriorityPct: 0, withoutSprintPct: 0, doing: 2, review: 1, staleDoing: 0 } });
    expect(acts).toEqual([]);
  });
});

describe('ProductPortfolioService', () => {
  const sites: SiteConfig[] = [{ id: 'norsk', name: 'Norsk', url: 'https://norsk.example', product: 'demo', repoPath: null }];
  const cfg = (token: string | null): NotionConfig => ({ token, dataSourceId: 'x', version: '2025-09-03', maxPages: 100 });
  const fetchImpl = (async (url: string) => {
    if (url.includes('api.notion.com')) {
      return new Response(JSON.stringify({ results: [{ id: 't1', url: 'u', created_time: '2026-10-01T00:00:00Z', last_edited_time: '2026-10-26T00:00:00Z', properties: { Name: { type: 'title', title: [{ plain_text: 'T' }] }, Status: { type: 'status', status: { name: 'Doing' } }, Catalog: { type: 'select', select: { name: '示例产品' } } } }], has_more: false }));
    }
    if (url.endsWith('/sitemap.xml')) return new Response('<urlset><url><loc>a</loc></url></urlset>');
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *');
    return new Response('<html><head><title>Hi</title></head><body><div id="root"></div></body></html>');
  }) as unknown as typeof fetch;

  it('combines notion, sites and extras; degrades without a token', async () => {
    const svc = new ProductPortfolioService(cfg('tok'), { taskDataSourceId: 'x', sites, staleDoingDays: 14 }, 0, { fetchImpl });
    const o = await svc.getOverview({ agentSuccess: [{ id: 'ops', successRate7d: 0.5 }] });
    expect(o.notion).toMatchObject({ configured: true, ok: true, totalPages: 1 });
    expect(o.products.find((p) => p.product === 'demo')!.open).toBe(1);
    expect(o.sites[0]).toMatchObject({ reachable: true, sitemapUrls: 1, prerendered: false });
    expect(o.actions.map((a) => a.id)).toEqual(expect.arrayContaining(['sitemap-thin-norsk', 'spa-norsk', 'agent-ops']));

    const noTok = new ProductPortfolioService(cfg(null), { taskDataSourceId: 'x', sites, staleDoingDays: 14 }, 0, { fetchImpl });
    const o2 = await noTok.getOverview();
    expect(o2.notion).toMatchObject({ configured: false, ok: false });
    expect(o2.hygiene).toBeNull();
  });
});
