import { withCdpTab, MetricsError } from './businessMetrics';
import { MANUAL_MIN_INTERVAL_MS, type CollectGate } from './collectGate';
import type { NotionPageLite } from './notionPipeline';
import { localDateKey, type WorkLogStore } from './workLog';
import { demoMode, demoPipelinePages, demoWechatArticles } from './demoData';

/**
 * 内容表现（公众号）：读取公众号后台“内容分析”里每篇文章的阅读人数，判断哪些是爆款，
 * 并尽量推断是哪个 OpenClaw 定时任务写出的初稿（按 Notion 内容库里的 Category 对应任务）。
 * 只读后台汇总（标题、发表日期、阅读人数、近 30 天每日阅读），不读取读者信息。
 */

const DAY = 86_400_000;

export interface WechatArticle {
  msgId: number;
  itemIdx: number;
  title: string;
  /** YYYY-MM-DD */
  publishDate: string;
  /** 发表以来（窗口内）阅读人数 */
  readUv: number;
  /** 最近 30 天每日阅读（最早 → 最近） */
  daily: number[];
  /** daily 最后一天的日期 YYYY-MM-DD */
  dailyEnd: string | null;
  link: string | null;
}

// ---------------------------------------------------------------- 读取公众号后台

export interface WechatArticlesConfig {
  cdpUrl: string;
  /** 统计起点（含）：新版内容分析从 2025-11-01 起有数据 */
  since: string;
  maxArticles: number;
}

export function defaultWechatArticlesConfig(env: NodeJS.ProcessEnv = process.env): WechatArticlesConfig {
  return { cdpUrl: env.CDP_URL?.trim() || env.WECHAT_CDP_URL?.trim() || 'http://127.0.0.1:9222', since: env.WECHAT_ARTICLES_SINCE?.trim() || '2025-11-01', maxArticles: Number(env.WECHAT_ARTICLES_MAX || 400) };
}

type RawAnalysisItem = { title?: unknown; msg_id?: unknown; item_idx?: unknown; ref_date?: unknown; total_read_uv?: unknown; tendency_list?: unknown };

/** "20261029_0,0,396,38,7"：日期是最后一天，数字按时间从早到晚排列（已用 10/27 发表的文章核对：396 在 10/27，7 在 10/29） */
export function parseTendency(raw: unknown): { daily: number[]; end: string | null } {
  if (typeof raw !== 'string') return { daily: [], end: null };
  const m = /^(\d{4})(\d{2})(\d{2})_(.*)$/.exec(raw.trim());
  if (!m) return { daily: [], end: null };
  const daily = m[4].split(',').map((x) => Number(x)).filter((n) => Number.isFinite(n));
  return { daily, end: `${m[1]}-${m[2]}-${m[3]}` };
}

export function parseAnalysisItem(x: RawAnalysisItem): WechatArticle | null {
  if (typeof x.title !== 'string' || typeof x.msg_id !== 'number' || typeof x.total_read_uv !== 'number') return null;
  const d = typeof x.ref_date === 'string' ? x.ref_date.replace(/\//g, '-') : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = parseTendency(x.tendency_list);
  return { msgId: x.msg_id, itemIdx: typeof x.item_idx === 'number' ? x.item_idx : 1, title: x.title.trim(), publishDate: d, readUv: x.total_read_uv, daily: t.daily, dailyEnd: t.end, link: null };
}

export async function collectWechatArticles(cfg: WechatArticlesConfig = defaultWechatArticlesConfig(), fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<WechatArticle[]> {
  const beginTs = Math.floor(Math.max(Date.parse(`${cfg.since}T00:00:00+08:00`), now - 420 * DAY) / 1000);
  const endTs = Math.floor(now / 1000);
  return withCdpTab(
    cfg.cdpUrl,
    'https://mp.weixin.qq.com/',
    async (cdp) => {
      let token = '';
      for (let i = 0; i < 25; i += 1) {
        const href = await cdp.evaluate<string>('location.href').catch(() => '');
        const m = /[?&]token=(\d+)/.exec(href);
        if (href.startsWith('https://mp.weixin.qq.com/cgi-bin/') && m) {
          token = m[1];
          break;
        }
        if (/loginpage|login/.test(href)) throw new MetricsError('WECHAT_NOT_LOGGED_IN', '公众号后台未登录，请在 9222 Chrome 里重新登录 mp.weixin.qq.com');
        await new Promise((r) => setTimeout(r, 1000));
      }
      if (!token) throw new MetricsError('WECHAT_NOT_LOGGED_IN', '公众号后台未登录，请在 9222 Chrome 里重新登录 mp.weixin.qq.com');
      const getJson = (path: string) =>
        cdp.evaluate<unknown>(`fetch(${JSON.stringify(path)}, { credentials: 'include' }).then(async (r) => { try { return await r.json(); } catch (e) { return null; } })`);
      const out: WechatArticle[] = [];
      let offset = 0;
      for (let page = 0; page < 40 && out.length < cfg.maxArticles; page += 1) {
        const path = `/misc/appmsganalysis?action=get_article_list&begin_timestamp=${beginTs}&end_timestamp=${endTs}&article_source=9999&offset=${offset}&count=50&token=${token}&lang=zh_CN&f=json&ajax=1`;
        const json = (await getJson(path)) as { base_resp?: { ret?: number }; article_list?: RawAnalysisItem[]; next_offset?: number } | null;
        if (json?.base_resp?.ret === 200013) throw new MetricsError('WECHAT_RATE_LIMITED', '公众号后台提示“操作太频繁”，自动读取先暂停一段时间');
        if (!json || json.base_resp?.ret !== 0 || !Array.isArray(json.article_list)) {
          if (page === 0) throw new MetricsError('WECHAT_ARTICLES_FAILED', '读取公众号“内容分析”失败：可能未登录或后台正在维护');
          break;
        }
        for (const raw of json.article_list) {
          const a = parseAnalysisItem(raw);
          if (a) out.push(a);
        }
        if (json.article_list.length === 0 || typeof json.next_offset !== 'number' || json.next_offset <= offset) break;
        offset = json.next_offset;
      }
      // 文章链接来自“已发表”列表（按 appmsgid + itemidx 对应）
      const links = new Map<string, string>();
      for (let begin = 0; begin < 200; begin += 20) {
        const path = `/cgi-bin/appmsgpublish?sub=list&begin=${begin}&count=20&query=&type=101_1_102_103&show_type=&free_publish_type=1_102_103&sub_action=list_ex&search_card=0&token=${token}&lang=zh_CN&f=json&ajax=1`;
        const json = (await getJson(path)) as { publish_page?: string } | null;
        if (!json?.publish_page) break;
        let list: Array<{ publish_info?: string }> = [];
        try {
          list = (JSON.parse(json.publish_page) as { publish_list?: Array<{ publish_info?: string }> }).publish_list ?? [];
        } catch {
          break;
        }
        if (list.length === 0) break;
        for (const item of list) {
          try {
            const info = JSON.parse(item.publish_info ?? '{}') as { appmsgex?: Array<{ appmsgid?: number; itemidx?: number; link?: string }> };
            for (const ex of info.appmsgex ?? []) if (ex.appmsgid && ex.link) links.set(`${ex.appmsgid}:${ex.itemidx ?? 1}`, ex.link.split('#')[0].replace(/[?&](chksm|sn|mid|idx|scene)=[^&]*/g, ''));
          } catch {
            /* skip item */
          }
        }
        if (out.every((a) => links.has(`${a.msgId}:${a.itemIdx}`))) break;
      }
      return out.map((a) => ({ ...a, link: links.get(`${a.msgId}:${a.itemIdx}`) ?? null }));
    },
    fetchImpl,
  );
}

// ---------------------------------------------------------------- 来源任务（Category → OpenClaw 任务）

export interface SourceDef {
  key: string;
  /** Notion 内容库里的 Category；手写/其他没有 */
  category: string | null;
  label: string;
  /** 对应的定时任务（可能有多个）名称，用于页面说明 */
  jobs: string[];
}

/**
 * Source kinds (Notion 内容库 Category → 来源任务) are generic by default and can be replaced
 * with env CONTENT_SOURCES — a JSON array like
 * [{"key":"radar","category":"选题雷达","label":"选题雷达 + 初稿","jobs":["选题雷达+初稿"]}].
 */
export function sourcesFromEnv(env: NodeJS.ProcessEnv = process.env): SourceDef[] {
  const raw = env.CONTENT_SOURCES?.trim();
  if (raw) {
    try {
      const j = JSON.parse(raw);
      if (Array.isArray(j) && j.every((s) => s && typeof s.key === 'string' && typeof s.label === 'string')) {
        return [
          ...j.map((s) => ({ key: s.key, category: typeof s.category === 'string' ? s.category : null, label: s.label, jobs: Array.isArray(s.jobs) ? s.jobs.map(String) : [] })),
          { key: 'manual', category: null, label: '我自己写的 / 其他', jobs: [] },
        ];
      }
    } catch {
      /* malformed JSON: keep defaults */
    }
  }
  return [
    { key: 'radar', category: '选题雷达', label: '选题雷达 + 初稿', jobs: [] },
    { key: 'weekly', category: '每周精选', label: '每周精选', jobs: [] },
    { key: 'manual', category: null, label: '我自己写的 / 其他', jobs: [] },
  ];
}

export const SOURCES: SourceDef[] = sourcesFromEnv();

export const SOURCE_BY_KEY = new Map(SOURCES.map((s) => [s.key, s] as const));
const SOURCE_BY_CATEGORY = new Map(SOURCES.filter((s) => s.category).map((s) => [s.category as string, s] as const));

// ---------------------------------------------------------------- 标题匹配

export function normalizeTitle(t: string): string {
  return t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i += 1) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** Dice 系数（按字符二元组），0..1 */
export function titleSimilarity(a: string, b: string): number {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ga = bigrams(na);
  const gb = bigrams(nb);
  let inter = 0;
  for (const [g, c] of ga) inter += Math.min(c, gb.get(g) ?? 0);
  const total = [...ga.values()].reduce((x, y) => x + y, 0) + [...gb.values()].reduce((x, y) => x + y, 0);
  return total === 0 ? 0 : (2 * inter) / total;
}

export type Confidence = 'high' | 'medium';

export interface Attribution {
  sourceKey: string;
  confidence: Confidence | 'manual';
  /** 匹配到的 Notion 草稿标题（用于核对） */
  matchedTitle: string | null;
  score: number | null;
}

const HIGH = 0.62;
const MEDIUM = 0.4;

const PREFIX_RULES: Array<{ re: RegExp; key: string }> = [];

/**
 * 推断一篇已发表文章来自哪个任务：
 * 1) 与 Notion 里发表日前 45 天～后 1 天创建的草稿比标题相似度，最相似且 ≥ 0.62 → 高把握；
 * 2) 否则按固定栏目标题前缀（可用 env CONTENT_SOURCES 配置的栏目）→ 中把握；
 * 3) 否则相似度 ≥ 0.4 → 中把握（显示匹配到的草稿标题供核对）；
 * 4) 都不是 → 不认（页面显示“未识别”，多半是你自己写的，可手动指定）。
 */
export function attributeArticle(article: Pick<WechatArticle, 'title' | 'publishDate'>, pages: Array<Pick<NotionPageLite, 'title' | 'category' | 'createdAt'>>): Attribution | null {
  const pub = Date.parse(`${article.publishDate}T12:00:00Z`);
  let best: { page: (typeof pages)[number]; score: number } | null = null;
  for (const p of pages) {
    if (!SOURCE_BY_CATEGORY.has(p.category)) continue;
    const created = Date.parse(p.createdAt);
    if (Number.isNaN(created) || created > pub + 1.5 * DAY || created < pub - 45 * DAY) continue;
    const score = titleSimilarity(article.title, p.title);
    if (!best || score > best.score) best = { page: p, score };
  }
  const fromBest = (): Attribution => ({
    sourceKey: (SOURCE_BY_CATEGORY.get((best as NonNullable<typeof best>).page.category) as SourceDef).key,
    confidence: (best as NonNullable<typeof best>).score >= HIGH ? 'high' : 'medium',
    matchedTitle: (best as NonNullable<typeof best>).page.title,
    score: Math.round((best as NonNullable<typeof best>).score * 100) / 100,
  });
  if (best && best.score >= HIGH) return fromBest();
  const norm = normalizeTitle(article.title);
  const rule = PREFIX_RULES.find((r) => r.re.test(norm));
  if (rule) return { sourceKey: rule.key, confidence: 'medium', matchedTitle: null, score: null };
  if (best && best.score >= MEDIUM) return fromBest();
  return null;
}

// ---------------------------------------------------------------- 爆款判断与按来源统计

export type Tier = 'hit' | 'good' | 'normal' | 'low' | 'new';

export const TIER_LABEL: Record<Tier, string> = { hit: '爆款', good: '不错', normal: '一般', low: '偏低', new: '观察中' };

export interface PerformanceThresholds {
  /** 成熟文章（发表满 7 天）的阅读人数中位数 */
  median: number;
  hit: number;
  good: number;
  low: number;
  sample: number;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function ageDays(publishDate: string, today: string): number {
  return Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${publishDate}T12:00:00Z`)) / DAY);
}

export function thresholdsFor(articles: Array<Pick<WechatArticle, 'readUv' | 'publishDate'>>, today: string): PerformanceThresholds {
  const mature = articles.filter((a) => ageDays(a.publishDate, today) >= 7).map((a) => a.readUv);
  const med = median(mature);
  return { median: Math.round(med), hit: Math.round(med * 2), good: Math.round(med * 1.25), low: Math.round(med * 0.5), sample: mature.length };
}

export function tierOf(a: Pick<WechatArticle, 'readUv' | 'publishDate'>, th: PerformanceThresholds, today: string): Tier {
  if (ageDays(a.publishDate, today) < 7) return 'new';
  if (th.sample < 5) return 'normal';
  if (a.readUv >= th.hit) return 'hit';
  if (a.readUv >= th.good) return 'good';
  if (a.readUv < th.low) return 'low';
  return 'normal';
}

export interface SourceStat {
  key: string;
  label: string;
  jobs: string[];
  count: number;
  matureCount: number;
  avgReaders: number | null;
  medianReaders: number | null;
  hits: number;
  hitRate: number | null;
  best: { title: string; readUv: number } | null;
}

export interface ArticleView extends WechatArticle {
  ageDays: number;
  tier: Tier;
  source: { key: string; label: string; confidence: Attribution['confidence'] | 'none'; matchedTitle: string | null; score: number | null };
  /** 与上一次快照相比的新增阅读人数（没有上一次时为 null） */
  gained: number | null;
  /** 发表后前 3 天阅读人数（早期表现，没有就是 null） */
  early3: number | null;
}

/** 发表后前 3 天（含发表当天）的阅读人数；只有发表日在最近 30 天的窗口内、且已过满 3 天才有 */
export function earlyReaders(a: Pick<WechatArticle, 'daily' | 'dailyEnd' | 'publishDate'>): number | null {
  if (!a.dailyEnd || a.daily.length === 0) return null;
  const fromEnd = Math.round((Date.parse(`${a.dailyEnd}T12:00:00Z`) - Date.parse(`${a.publishDate}T12:00:00Z`)) / DAY);
  const start = a.daily.length - 1 - fromEnd;
  if (fromEnd < 2 || start < 0) return null;
  return a.daily.slice(start, start + 3).reduce((x, y) => x + y, 0);
}

export function sourceStats(articles: ArticleView[]): SourceStat[] {
  const groups = new Map<string, ArticleView[]>();
  for (const a of articles) {
    const k = a.source.confidence === 'none' ? 'unknown' : a.source.key;
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  const stats: SourceStat[] = [];
  for (const [key, list] of groups) {
    const def = SOURCE_BY_KEY.get(key);
    const mature = list.filter((a) => a.tier !== 'new');
    const reads = mature.map((a) => a.readUv);
    const best = [...list].sort((a, b) => b.readUv - a.readUv)[0];
    const hits = mature.filter((a) => a.tier === 'hit').length;
    stats.push({
      key,
      label: def?.label ?? '未识别来源',
      jobs: def?.jobs ?? [],
      count: list.length,
      matureCount: mature.length,
      avgReaders: reads.length ? Math.round(reads.reduce((x, y) => x + y, 0) / reads.length) : null,
      medianReaders: reads.length ? Math.round(median(reads)) : null,
      hits,
      hitRate: mature.length ? Math.round((hits / mature.length) * 100) : null,
      best: best ? { title: best.title, readUv: best.readUv } : null,
    });
  }
  return stats.sort((a, b) => (b.avgReaders ?? -1) - (a.avgReaders ?? -1));
}

// ---------------------------------------------------------------- 本地存储（快照 + 手动指定来源）

export class ContentPerformanceStore {
  constructor(private readonly store: WorkLogStore) {
    const db = store.database;
    db.exec(`CREATE TABLE IF NOT EXISTS wechat_article_snapshots (
      date TEXT NOT NULL, msg_id INTEGER NOT NULL, item_idx INTEGER NOT NULL,
      title TEXT NOT NULL, publish_date TEXT NOT NULL, read_uv INTEGER NOT NULL, link TEXT,
      PRIMARY KEY (date, msg_id, item_idx)
    )`);
    db.exec('CREATE TABLE IF NOT EXISTS wechat_article_sources (msg_id INTEGER NOT NULL, item_idx INTEGER NOT NULL, source_key TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (msg_id, item_idx))');
    db.exec('CREATE TABLE IF NOT EXISTS content_performance_meta (id INTEGER PRIMARY KEY CHECK (id = 1), fetched_at TEXT NOT NULL, daily_json TEXT NOT NULL)');
  }

  save(articles: WechatArticle[], now = Date.now()): void {
    const date = localDateKey(now);
    const db = this.store.database;
    const ins = db.prepare('INSERT INTO wechat_article_snapshots (date, msg_id, item_idx, title, publish_date, read_uv, link) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(date, msg_id, item_idx) DO UPDATE SET title = excluded.title, read_uv = excluded.read_uv, link = excluded.link');
    const tx = db.transaction(() => {
      for (const a of articles) ins.run(date, a.msgId, a.itemIdx, a.title, a.publishDate, a.readUv, a.link);
      const daily: Record<string, { daily: number[]; end: string | null }> = {};
      for (const a of articles) daily[`${a.msgId}:${a.itemIdx}`] = { daily: a.daily, end: a.dailyEnd };
      db.prepare('INSERT INTO content_performance_meta (id, fetched_at, daily_json) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET fetched_at = excluded.fetched_at, daily_json = excluded.daily_json').run(new Date(now).toISOString(), JSON.stringify(daily));
    });
    tx();
  }

  /** 最近一次读取的文章（每篇取最新一天的快照） */
  latest(): { fetchedAt: string | null; articles: WechatArticle[]; previous: Map<string, number> } {
    const db = this.store.database;
    const meta = db.prepare('SELECT fetched_at AS fetchedAt, daily_json AS dailyJson FROM content_performance_meta WHERE id = 1').get() as { fetchedAt: string; dailyJson: string } | undefined;
    const lastDate = (db.prepare('SELECT MAX(date) AS d FROM wechat_article_snapshots').get() as { d: string | null }).d;
    if (!lastDate) return { fetchedAt: null, articles: [], previous: new Map() };
    let daily: Record<string, { daily: number[]; end: string | null }> = {};
    try {
      daily = JSON.parse(meta?.dailyJson ?? '{}');
    } catch {
      /* ignore */
    }
    const rows = db.prepare('SELECT msg_id AS msgId, item_idx AS itemIdx, title, publish_date AS publishDate, read_uv AS readUv, link FROM wechat_article_snapshots WHERE date = ?').all(lastDate) as Array<Omit<WechatArticle, 'daily' | 'dailyEnd'>>;
    const prevDate = (db.prepare('SELECT MAX(date) AS d FROM wechat_article_snapshots WHERE date < ?').get(lastDate) as { d: string | null }).d;
    const previous = new Map<string, number>();
    if (prevDate) for (const r of db.prepare('SELECT msg_id AS m, item_idx AS i, read_uv AS v FROM wechat_article_snapshots WHERE date = ?').all(prevDate) as Array<{ m: number; i: number; v: number }>) previous.set(`${r.m}:${r.i}`, r.v);
    return {
      fetchedAt: meta?.fetchedAt ?? null,
      articles: rows.map((r) => ({ ...r, daily: daily[`${r.msgId}:${r.itemIdx}`]?.daily ?? [], dailyEnd: daily[`${r.msgId}:${r.itemIdx}`]?.end ?? null })),
      previous,
    };
  }

  overrides(): Map<string, string> {
    const rows = this.store.database.prepare('SELECT msg_id AS m, item_idx AS i, source_key AS k FROM wechat_article_sources').all() as Array<{ m: number; i: number; k: string }>;
    return new Map(rows.map((r) => [`${r.m}:${r.i}`, r.k] as const));
  }

  setSource(msgId: number, itemIdx: number, sourceKey: string | null, now = Date.now()): void {
    const db = this.store.database;
    if (sourceKey == null) {
      db.prepare('DELETE FROM wechat_article_sources WHERE msg_id = ? AND item_idx = ?').run(msgId, itemIdx);
      return;
    }
    db.prepare('INSERT INTO wechat_article_sources (msg_id, item_idx, source_key, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(msg_id, item_idx) DO UPDATE SET source_key = excluded.source_key, updated_at = excluded.updated_at').run(msgId, itemIdx, sourceKey, new Date(now).toISOString());
  }
}

// ---------------------------------------------------------------- 组装页面数据

export interface ContentPerformanceOverview {
  generatedAt: string;
  fetchedAt: string | null;
  today: string;
  source: { ok: boolean; error?: string; articles: number };
  thresholds: PerformanceThresholds;
  totals: { articles: number; hits: number; readersTotal: number; attributed: number; unattributed: number };
  sources: SourceStat[];
  articles: ArticleView[];
  sourceOptions: Array<{ key: string; label: string }>;
  notion: { ok: boolean; error?: string };
}

export function buildOverview(args: {
  articles: WechatArticle[];
  previous: Map<string, number>;
  pages: Array<Pick<NotionPageLite, 'title' | 'category' | 'createdAt'>>;
  overrides: Map<string, string>;
  fetchedAt: string | null;
  now?: number;
  error?: string;
  notion: { ok: boolean; error?: string };
}): ContentPerformanceOverview {
  const now = args.now ?? Date.now();
  const today = localDateKey(now);
  const th = thresholdsFor(args.articles, today);
  const views: ArticleView[] = args.articles
    .map((a) => {
      const key = `${a.msgId}:${a.itemIdx}`;
      const manual = args.overrides.get(key);
      const auto = manual ? null : attributeArticle(a, args.pages);
      const source: ArticleView['source'] = manual && SOURCE_BY_KEY.has(manual)
        ? { key: manual, label: (SOURCE_BY_KEY.get(manual) as SourceDef).label, confidence: 'manual', matchedTitle: null, score: null }
        : auto
          ? { key: auto.sourceKey, label: (SOURCE_BY_KEY.get(auto.sourceKey) as SourceDef).label, confidence: auto.confidence, matchedTitle: auto.matchedTitle, score: auto.score }
          : { key: 'unknown', label: '未识别', confidence: 'none', matchedTitle: null, score: null };
      const prev = args.previous.get(key);
      return { ...a, ageDays: ageDays(a.publishDate, today), tier: tierOf(a, th, today), source, gained: prev == null ? null : a.readUv - prev, early3: earlyReaders(a) };
    })
    .sort((x, y) => y.readUv - x.readUv);
  const attributed = views.filter((v) => v.source.confidence !== 'none').length;
  return {
    generatedAt: new Date(now).toISOString(),
    fetchedAt: args.fetchedAt,
    today,
    source: { ok: !args.error, error: args.error, articles: views.length },
    thresholds: th,
    totals: { articles: views.length, hits: views.filter((v) => v.tier === 'hit').length, readersTotal: views.reduce((s, v) => s + v.readUv, 0), attributed, unattributed: views.length - attributed },
    sources: sourceStats(views),
    articles: views,
    sourceOptions: SOURCES.map((s) => ({ key: s.key, label: s.label })),
    notion: args.notion,
  };
}

// ---------------------------------------------------------------- 服务（读取 + 缓存 + 手动指定来源）

export interface ContentPerformanceDeps {
  store: ContentPerformanceStore;
  collect?: () => Promise<WechatArticle[]>;
  fetchPages?: () => Promise<NotionPageLite[]>;
  /** 数据超过这个时长就在打开页面时自动重新读取（默认 24 小时） */
  staleMs?: number;
  /** 暂停自动读取（频率限制 / 登录失效）；不传就不暂停 */
  gate?: CollectGate;
  /** 手动点“重新读取”的最短间隔 */
  manualMinIntervalMs?: number;
}

export class ContentPerformanceService {
  private inflight: Promise<void> | null = null;
  private lastError: string | null = null;
  private pagesCache: { at: number; pages: NotionPageLite[]; error?: string } | null = null;

  constructor(private readonly deps: ContentPerformanceDeps) {}

  private async refresh(now: number, auto: boolean): Promise<void> {
    if (!this.deps.collect) return;
    if (!this.inflight) {
      this.inflight = (async () => {
        try {
          if (auto) this.deps.gate?.assertOpen('wechat', now);
          const articles = await (this.deps.collect as () => Promise<WechatArticle[]>)();
          if (articles.length > 0) this.deps.store.save(articles, now);
          this.lastError = articles.length === 0 ? '公众号后台没有返回文章（可能后台正在维护），先显示上次的数据' : null;
          if (!auto) this.deps.gate?.noteSuccess('wechat');
        } catch (e) {
          if (!(e instanceof MetricsError && e.code === 'COLLECT_PAUSED')) this.deps.gate?.noteFailure('wechat', e, now);
          this.lastError = e instanceof MetricsError ? e.message : '读取公众号后台失败，先显示上次的数据';
        }
      })().finally(() => {
        this.inflight = null;
      });
    }
    await this.inflight;
  }

  private async notionPages(now: number): Promise<{ pages: NotionPageLite[]; error?: string }> {
    if (!this.deps.fetchPages) return { pages: [], error: 'Notion 未接入' };
    if (this.pagesCache && now - this.pagesCache.at < 600_000) return this.pagesCache;
    try {
      this.pagesCache = { at: now, pages: await this.deps.fetchPages() };
    } catch {
      this.pagesCache = { at: now, pages: this.pagesCache?.pages ?? [], error: '读取 Notion 内容库失败，来源任务可能不全' };
    }
    return this.pagesCache;
  }

  async getOverview(opts: { refresh?: boolean; now?: number } = {}): Promise<ContentPerformanceOverview> {
    const now = opts.now ?? Date.now();
    if (demoMode()) {
      // 演示模式：虚构文章 + 虚构来源任务，绝不读公众号后台或 Notion。
      let latest = this.deps.store.latest();
      if (!latest.fetchedAt) {
        this.deps.store.save(demoWechatArticles(now), now);
        latest = this.deps.store.latest();
      }
      return buildOverview({
        articles: latest.articles,
        previous: latest.previous,
        pages: demoPipelinePages(now),
        overrides: this.deps.store.overrides(),
        fetchedAt: latest.fetchedAt,
        now,
        notion: { ok: true },
      });
    }
    const staleMs = this.deps.staleMs ?? 24 * 3_600_000;
    const minManual = this.deps.manualMinIntervalMs ?? MANUAL_MIN_INTERVAL_MS;
    let latest = this.deps.store.latest();
    const age = latest.fetchedAt ? now - Date.parse(latest.fetchedAt) : Infinity;
    if (opts.refresh ? age >= minManual : age > staleMs) {
      await this.refresh(now, !opts.refresh);
      latest = this.deps.store.latest();
    }
    const notion = await this.notionPages(now);
    return buildOverview({
      articles: latest.articles,
      previous: latest.previous,
      pages: notion.pages,
      overrides: this.deps.store.overrides(),
      fetchedAt: latest.fetchedAt,
      now,
      error: this.lastError ?? undefined,
      notion: { ok: !notion.error, error: notion.error },
    });
  }

  setSource(msgId: unknown, itemIdx: unknown, sourceKey: unknown): void {
    const m = Number(msgId);
    const i = Number(itemIdx);
    if (!Number.isInteger(m) || m <= 0 || !Number.isInteger(i) || i < 0) throw new MetricsError('BAD_ARTICLE', '文章 id 无效');
    if (sourceKey !== null && (typeof sourceKey !== 'string' || !SOURCE_BY_KEY.has(sourceKey))) throw new MetricsError('BAD_SOURCE', '来源任务无效');
    this.deps.store.setSource(m, i, sourceKey as string | null);
  }
}
