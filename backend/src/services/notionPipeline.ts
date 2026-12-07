import { redactText } from './redact';
import { demoMode, demoPipelinePages } from './demoData';

/**
 * Content pipeline view (read-only) backed by the Notion "Blog Content Management" data source.
 * Only page metadata is read (title, category, status, tags, dates, links, SEO score). Page bodies and the
 * long "Content Brief" field are never requested into the response. The only Notion call is the data-source
 * query endpoint (a POST that does not modify anything).
 */

export interface NotionConfig {
  token: string | null;
  dataSourceId: string;
  version: string;
  maxPages: number;
}

export function defaultNotionConfig(env: NodeJS.ProcessEnv = process.env): NotionConfig {
  return {
    token: env.NOTION_API_KEY?.trim() || null,
    dataSourceId: env.NOTION_DATA_SOURCE_ID?.trim() || '',
    version: env.NOTION_VERSION?.trim() || '2025-09-03',
    maxPages: Number(env.NOTION_MAX_PAGES || 2000),
  };
}

export interface NotionPageLite {
  id: string;
  url: string;
  title: string;
  category: string;
  status: string;
  tags: string[];
  createdAt: string;
  editedAt: string;
  publishDate: string | null;
  link: string | null;
  seoScore: number | null;
}

export const STATUS_ORDER = ['Idea', 'Draft', 'In Review', 'Scheduled', 'Published'] as const;
const DAY = 86_400_000;

type Prop = { type?: string; [k: string]: unknown };
type RawPage = {
  id: string;
  url?: string;
  created_time: string;
  last_edited_time: string;
  archived?: boolean;
  in_trash?: boolean;
  properties: Record<string, Prop>;
};

export function toLite(raw: RawPage): NotionPageLite {
  const p = raw.properties || {};
  const text = (v?: Prop) => (Array.isArray(v?.title) ? (v!.title as Array<{ plain_text?: string }>).map((t) => t.plain_text || '').join('') : '');
  const select = (v?: Prop) => ((v?.select as { name?: string } | null)?.name ?? (v?.status as { name?: string } | null)?.name ?? '');
  const tags = Array.isArray(p.Tags?.multi_select) ? (p.Tags!.multi_select as Array<{ name: string }>).map((t) => t.name) : [];
  const date = (p['Publish Date']?.date as { start?: string } | null)?.start ?? null;
  return {
    id: raw.id,
    url: raw.url || '',
    title: text(p.Title).trim() || '(无标题)',
    category: select(p.Category) || '未分类',
    status: select(p.Status) || '未设置',
    tags,
    createdAt: raw.created_time,
    editedAt: raw.last_edited_time,
    publishDate: date,
    link: (p.Link?.url as string | null) ?? null,
    seoScore: typeof p['SEO Score']?.number === 'number' ? (p['SEO Score']!.number as number) : null,
  };
}

export async function fetchAllPages(cfg: NotionConfig, fetchImpl: typeof fetch = fetch): Promise<NotionPageLite[]> {
  if (!cfg.token) throw new Error('NOTION_NOT_CONFIGURED');
  const out: NotionPageLite[] = [];
  let cursor: string | undefined;
  while (out.length < cfg.maxPages) {
    const res = await fetchImpl(`https://api.notion.com/v1/data_sources/${cfg.dataSourceId}/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Notion-Version': cfg.version, 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`NOTION_HTTP_${res.status}`);
    const json = (await res.json()) as { results: RawPage[]; has_more?: boolean; next_cursor?: string | null };
    for (const r of json.results) if (!r.archived && !r.in_trash) out.push(toLite(r));
    if (!json.has_more || !json.next_cursor) break;
    cursor = json.next_cursor;
  }
  return out;
}

export interface PipelineItem {
  id: string;
  title: string;
  category: string;
  status: string;
  createdAt: string;
  editedAt: string;
  ageDays: number;
  url: string;
}

export interface PipelineOverview {
  generatedAt: string;
  source: { configured: boolean; ok: boolean; error?: string; total: number };
  totals: { total: number; byStatus: Record<string, number>; draftBacklog: number; staleDrafts: number; publishedRate: number | null };
  funnel: Array<{ category: string; total: number; counts: Record<string, number> }>;
  daily: Array<{ date: string; total: number; byCategory: Record<string, number> }>;
  dailyCategories: string[];
  review: PipelineItem[];
  stale: PipelineItem[];
  published: Array<{ id: string; title: string; category: string; publishDate: string | null; link: string | null; url: string }>;
  titles: { recent: number; avgLength: number | null; duplicatedPhrases: Array<{ phrase: string; count: number }> };
}

function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toItem(p: NotionPageLite, now: number): PipelineItem {
  return {
    id: p.id,
    title: redactText(p.title, 120),
    category: p.category,
    status: p.status,
    createdAt: p.createdAt,
    editedAt: p.editedAt,
    ageDays: Math.max(0, Math.floor((now - Date.parse(p.createdAt)) / DAY)),
    url: p.url,
  };
}

/** Find phrases (>= 8 chars) that recur across recent titles — catches template-y headlines. */
export function repeatedPhrases(titles: string[], minLen = 8, minCount = 2): Array<{ phrase: string; count: number }> {
  const counts = new Map<string, number>();
  for (const t of titles) {
    const seen = new Set<string>();
    const clean = t.replace(/\s+/g, '');
    for (let i = 0; i + minLen <= clean.length; i += 1) {
      for (let len = minLen; len <= Math.min(14, clean.length - i); len += 1) seen.add(clean.slice(i, i + len));
    }
    for (const s of seen) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const cjk = (t: string) => (t.match(/[\u4e00-\u9fff]/g) || []).length;
  const overlaps = (a: string, b: string) => {
    for (let i = 0; i + 6 <= a.length; i += 1) if (b.includes(a.slice(i, i + 6))) return true;
    return false;
  };
  const hits = [...counts.entries()]
    .filter(([phrase, c]) => c >= minCount && cjk(phrase) >= 5)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
  const picked: Array<{ phrase: string; count: number }> = [];
  for (const [phrase, count] of hits) {
    if (picked.some((p) => p.phrase.includes(phrase) || phrase.includes(p.phrase) || overlaps(p.phrase, phrase))) continue;
    picked.push({ phrase, count });
    if (picked.length >= 5) break;
  }
  return picked;
}

export function buildPipeline(pages: NotionPageLite[], opts: { now?: number; days?: number; staleDays?: number } = {}): Omit<PipelineOverview, 'generatedAt' | 'source'> {
  const now = opts.now ?? Date.now();
  const nDays = opts.days ?? 14;
  const staleDays = opts.staleDays ?? 3;

  const byStatus: Record<string, number> = {};
  const funnelMap = new Map<string, Record<string, number>>();
  for (const p of pages) {
    byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
    const row = funnelMap.get(p.category) ?? {};
    row[p.status] = (row[p.status] ?? 0) + 1;
    funnelMap.set(p.category, row);
  }
  const funnel = [...funnelMap.entries()]
    .map(([category, counts]) => ({ category, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total);

  const drafts = pages.filter((p) => p.status === 'Draft');
  const stale = drafts
    .filter((p) => now - Date.parse(p.createdAt) > staleDays * DAY)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const review = drafts
    .filter((p) => now - Date.parse(p.createdAt) <= 2 * DAY)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const days: string[] = [];
  for (let i = nDays - 1; i >= 0; i -= 1) days.push(dayKey(now - i * DAY));
  const dailyMap = new Map(days.map((d) => [d, {} as Record<string, number>] as const));
  const catTotals = new Map<string, number>();
  for (const p of pages) {
    const row = dailyMap.get(dayKey(Date.parse(p.createdAt)));
    if (!row) continue;
    row[p.category] = (row[p.category] ?? 0) + 1;
    catTotals.set(p.category, (catTotals.get(p.category) ?? 0) + 1);
  }
  const daily = days.map((date) => {
    const byCategory = dailyMap.get(date)!;
    return { date, byCategory, total: Object.values(byCategory).reduce((a, b) => a + b, 0) };
  });

  const published = pages
    .filter((p) => p.status === 'Published')
    .sort((a, b) => Date.parse(b.publishDate || b.editedAt) - Date.parse(a.publishDate || a.editedAt))
    .slice(0, 15)
    .map((p) => ({ id: p.id, title: redactText(p.title, 120), category: p.category, publishDate: p.publishDate, link: p.link, url: p.url }));

  const recentTitles = pages
    .filter((p) => now - Date.parse(p.createdAt) <= 14 * DAY)
    .map((p) => p.title)
    .filter((t) => !/选题\+初稿 - \d{4}-\d{2}-\d{2}$/.test(t) && !/^云原生(热点|日报)/.test(t));
  const published1 = byStatus.Published ?? 0;

  return {
    totals: {
      total: pages.length,
      byStatus,
      draftBacklog: drafts.length,
      staleDrafts: stale.length,
      publishedRate: pages.length ? published1 / pages.length : null,
    },
    funnel,
    daily,
    dailyCategories: [...catTotals.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c),
    review: review.slice(0, 20).map((p) => toItem(p, now)),
    stale: stale.slice(0, 20).map((p) => toItem(p, now)),
    published,
    titles: {
      recent: recentTitles.length,
      avgLength: recentTitles.length ? Math.round(recentTitles.reduce((a, t) => a + [...t].length, 0) / recentTitles.length) : null,
      duplicatedPhrases: repeatedPhrases(recentTitles),
    },
  };
}

export class NotionPipelineService {
  private cache: { at: number; value: PipelineOverview } | null = null;

  constructor(
    private readonly config: NotionConfig = defaultNotionConfig(),
    private readonly cacheMs = 300_000,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async getOverview(force = false): Promise<PipelineOverview> {
    const now = Date.now();
    if (!force && this.cache && now - this.cache.at < this.cacheMs) return this.cache.value;
    if (demoMode()) {
      const pages = demoPipelinePages(now);
      const value: PipelineOverview = {
        generatedAt: new Date(now).toISOString(),
        ...buildPipeline(pages, { now }),
        source: { configured: true, ok: true, total: pages.length },
      };
      this.cache = { at: now, value };
      return value;
    }
    const empty = buildPipeline([], { now });
    const base = { generatedAt: new Date(now).toISOString(), ...empty };
    if (!this.config.token || !this.config.dataSourceId) {
      return { ...base, source: { configured: false, ok: false, error: '未配置 NOTION_API_KEY / NOTION_DATA_SOURCE_ID（在 backend/.env.local 中设置）', total: 0 } };
    }
    try {
      const pages = await fetchAllPages(this.config, this.fetchImpl);
      const value: PipelineOverview = {
        generatedAt: new Date(now).toISOString(),
        ...buildPipeline(pages, { now }),
        source: { configured: true, ok: true, total: pages.length },
      };
      this.cache = { at: now, value };
      return value;
    } catch (e) {
      if (this.cache) return { ...this.cache.value, source: { ...this.cache.value.source, ok: false, error: `刷新失败，显示缓存：${redactText((e as Error).message, 80)}` } };
      return { ...base, source: { configured: true, ok: false, error: redactText(`读取 Notion 失败：${(e as Error).message}`, 120), total: 0 } };
    }
  }
}
