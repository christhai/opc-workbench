import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { redactText } from './redact';
import { demoMode, demoPortfolioRepos, demoPortfolioSites, demoTasks } from './demoData';
import { PRODUCT_IDS, catalogMapFromEnv, productOfCatalog, type ProductId } from './productLines';
import type { NotionConfig } from './notionPipeline';

/**
 * Product portfolio (read-only): combines the Notion task board, live site health and local git state
 * of the configured product sites into one overview.
 * It reads task metadata only (no page bodies, no attachments, no assignees) and runs read-only git commands.
 */

export { PRODUCT_IDS };
export type { ProductId };

export interface SiteConfig {
  id: string;
  name: string;
  url: string;
  product: ProductId;
  repoPath: string | null;
}

export interface PortfolioConfig {
  taskDataSourceId: string;
  sites: SiteConfig[];
  staleDoingDays: number;
}

/**
 * Sites/repos to watch are configured with env WORKBENCH_SITES — a JSON array like
 * [{"id":"my-site","name":"我的站点","url":"https://example.com","product":"demo","repoPath":"~/code/my-site"}].
 * With none configured the site/repo sections simply stay empty.
 */
export function sitesFromEnv(env: NodeJS.ProcessEnv = process.env): SiteConfig[] {
  const raw = env.WORKBENCH_SITES?.trim();
  if (!raw) return [];
  try {
    const j = JSON.parse(raw);
    if (!Array.isArray(j)) return [];
    return j
      .filter((s): s is Record<string, unknown> => s && typeof s === 'object' && typeof s.id === 'string' && typeof s.url === 'string')
      .map((s) => ({
        id: String(s.id),
        name: typeof s.name === 'string' ? s.name : String(s.id),
        url: String(s.url),
        product: (PRODUCT_IDS as readonly string[]).includes(String(s.product)) ? (s.product as ProductId) : 'other',
        repoPath: typeof s.repoPath === 'string' && s.repoPath ? s.repoPath.replace(/^~/, env.HOME || '') : null,
      }));
  } catch {
    return [];
  }
}

export function defaultPortfolioConfig(env: NodeJS.ProcessEnv = process.env): PortfolioConfig {
  return {
    taskDataSourceId: env.NOTION_TASK_DATA_SOURCE_ID?.trim() || '',
    staleDoingDays: 14,
    sites: sitesFromEnv(env),
  };
}

// ---------------------------------------------------------------- tasks (Notion)

export interface TaskLite {
  id: string;
  url: string;
  name: string;
  status: string;
  type: string | null;
  priority: string | null;
  catalog: string | null;
  subCatalog: string | null;
  tags: string[];
  sprints: string[];
  hasDue: boolean;
  due: string | null;
  hasEpic: boolean;
  createdAt: string;
  editedAt: string;
}

type Prop = { type?: string; [k: string]: unknown };
type RawTask = { id: string; url?: string; created_time: string; last_edited_time: string; archived?: boolean; in_trash?: boolean; properties: Record<string, Prop> };

export function toTask(raw: RawTask): TaskLite {
  const p = raw.properties || {};
  const title = Array.isArray(p.Name?.title) ? (p.Name!.title as Array<{ plain_text?: string }>).map((t) => t.plain_text || '').join('') : '';
  const sel = (v?: Prop) => ((v?.select as { name?: string } | null)?.name ?? (v?.status as { name?: string } | null)?.name ?? null);
  const multi = (v?: Prop) => (Array.isArray(v?.multi_select) ? (v!.multi_select as Array<{ name: string }>).map((t) => t.name) : []);
  return {
    id: raw.id,
    url: raw.url || '',
    name: title.trim() || '(无标题)',
    status: sel(p.Status) || '未设置',
    type: sel(p.Type),
    priority: sel(p.Priority),
    catalog: sel(p.Catalog),
    subCatalog: sel(p['Sub-Catalog']),
    tags: multi(p.Tag),
    sprints: multi(p.Sprint),
    hasDue: Boolean((p['Due date']?.date as { start?: string } | null)?.start),
    due: (p['Due date']?.date as { start?: string } | null)?.start ?? null,
    hasEpic: Array.isArray(p.Epic?.relation) && (p.Epic!.relation as unknown[]).length > 0,
    createdAt: raw.created_time,
    editedAt: raw.last_edited_time,
  };
}

export async function fetchTasks(cfg: NotionConfig, dataSourceId: string, fetchImpl: typeof fetch = fetch): Promise<TaskLite[]> {
  if (!cfg.token || !dataSourceId) throw new Error('NOTION_NOT_CONFIGURED');
  const out: TaskLite[] = [];
  let cursor: string | undefined;
  while (out.length < cfg.maxPages) {
    const res = await fetchImpl(`https://api.notion.com/v1/data_sources/${dataSourceId}/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Notion-Version': cfg.version, 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`NOTION_HTTP_${res.status}`);
    const json = (await res.json()) as { results: RawTask[]; has_more?: boolean; next_cursor?: string | null };
    for (const r of json.results) if (!r.archived && !r.in_trash) out.push(toTask(r));
    if (!json.has_more || !json.next_cursor) break;
    cursor = json.next_cursor;
  }
  return out;
}

/** Auto-generated article drafts that live in the task board (Catalog = 文章输出); they are not real tasks. */
export function isAutoDraft(t: TaskLite): boolean {
  return t.catalog === '文章输出';
}

/**
 * Classify a Notion task into a product line by its Catalog select value.
 * The mapping defaults to the generic line names (公众号业务→content, 小红书业务→xhs, 示例产品→demo)
 * and can be overridden/extended with env NOTION_CATALOG_MAP (JSON object, e.g. {"我的博客":"content"}).
 * Unmapped Catalog values — and tasks with no Catalog — land in 'other' ("未归类"), never dropped.
 */
export function classifyTask(t: TaskLite, map: Record<string, ProductId> = catalogMapFromEnv()): ProductId {
  return productOfCatalog(t.catalog, map);
}

export const OPEN_STATUSES = ['TO DO', 'Grooming', 'Doing', 'Review'] as const;
const DAY = 86_400_000;

export interface TaskBrief {
  id: string;
  name: string;
  status: string;
  priority: string | null;
  url: string;
  staleDays: number;
}

export interface ProductTaskStats {
  product: ProductId;
  open: number;
  byStatus: Record<string, number>;
  done30d: number;
  doing: TaskBrief[];
  review: TaskBrief[];
  todo: TaskBrief[];
  staleDoing: number;
  okr: TaskBrief[];
}

export interface Hygiene {
  realTasks: number;
  autoDrafts: number;
  archived: number;
  openReal: number;
  withoutDuePct: number | null;
  withoutPriorityPct: number | null;
  withoutSprintPct: number | null;
  doing: number;
  review: number;
  staleDoing: number;
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null);

export function buildTaskStats(tasks: TaskLite[], opts: { now?: number; staleDoingDays?: number } = {}): { products: ProductTaskStats[]; hygiene: Hygiene } {
  const now = opts.now ?? Date.now();
  const staleMs = (opts.staleDoingDays ?? 14) * DAY;
  const real = tasks.filter((t) => !isAutoDraft(t));
  const brief = (t: TaskLite): TaskBrief => ({ id: t.id, name: redactText(t.name, 90), status: t.status, priority: t.priority, url: t.url, staleDays: Math.floor((now - Date.parse(t.editedAt)) / DAY) });

  const products: ProductTaskStats[] = PRODUCT_IDS.map((product) => {
    const mine = real.filter((t) => classifyTask(t) === product);
    const open = mine.filter((t) => (OPEN_STATUSES as readonly string[]).includes(t.status));
    const byStatus: Record<string, number> = {};
    for (const t of mine) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    const doing = open.filter((t) => t.status === 'Doing');
    const byRecency = (a: TaskLite, b: TaskLite) => Date.parse(b.editedAt) - Date.parse(a.editedAt);
    return {
      product,
      open: open.length,
      byStatus,
      done30d: mine.filter((t) => t.status === 'Done' && now - Date.parse(t.editedAt) <= 30 * DAY).length,
      doing: doing.sort(byRecency).slice(0, 8).map(brief),
      review: open.filter((t) => t.status === 'Review').sort(byRecency).slice(0, 6).map(brief),
      todo: open.filter((t) => t.status === 'TO DO' || t.status === 'Grooming').sort(byRecency).slice(0, 6).map(brief),
      staleDoing: doing.filter((t) => now - Date.parse(t.editedAt) > staleMs).length,
      okr: mine.filter((t) => t.status !== 'Archived' && (/^【?OKR/i.test(t.name) || t.type === 'Epic')).sort(byRecency).slice(0, 6).map(brief),
    };
  });

  const openReal = real.filter((t) => (OPEN_STATUSES as readonly string[]).includes(t.status));
  const hygiene: Hygiene = {
    realTasks: real.length,
    autoDrafts: tasks.length - real.length,
    archived: real.filter((t) => t.status === 'Archived').length,
    openReal: openReal.length,
    withoutDuePct: pct(openReal.filter((t) => !t.hasDue).length, openReal.length),
    withoutPriorityPct: pct(openReal.filter((t) => !t.priority).length, openReal.length),
    withoutSprintPct: pct(openReal.filter((t) => t.sprints.length === 0).length, openReal.length),
    doing: openReal.filter((t) => t.status === 'Doing').length,
    review: openReal.filter((t) => t.status === 'Review').length,
    staleDoing: openReal.filter((t) => t.status === 'Doing' && now - Date.parse(t.editedAt) > staleMs).length,
  };
  return { products, hygiene };
}

// ---------------------------------------------------------------- site health

export interface SiteHealth {
  id: string;
  name: string;
  url: string;
  product: ProductId;
  reachable: boolean;
  status: number | null;
  ms: number | null;
  title: string | null;
  hasDescription: boolean;
  hasCanonical: boolean;
  bodyTextChars: number | null;
  prerendered: boolean | null;
  robotsOk: boolean;
  sitemapUrls: number | null;
  error?: string;
}

export function analyzeHtml(html: string): { title: string | null; hasDescription: boolean; hasCanonical: boolean; bodyTextChars: number } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim() ?? null;
  const hasDescription = /<meta[^>]+name=["']description["'][^>]*content=["'][^"']+/i.test(html) || /<meta[^>]+content=["'][^"']+["'][^>]*name=["']description["']/i.test(html);
  const hasCanonical = /<link[^>]+rel=["']canonical["']/i.test(html);
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const text = body.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
  return { title: title ? redactText(title.replace(/&amp;/g, '&'), 90) : null, hasDescription, hasCanonical, bodyTextChars: text.length };
}

export function countSitemapUrls(xml: string): number {
  return (xml.match(/<loc>/gi) || []).length;
}

export async function checkSite(site: SiteConfig, fetchImpl: typeof fetch = fetch): Promise<SiteHealth> {
  const base: SiteHealth = { id: site.id, name: site.name, url: site.url, product: site.product, reachable: false, status: null, ms: null, title: null, hasDescription: false, hasCanonical: false, bodyTextChars: null, prerendered: null, robotsOk: false, sitemapUrls: null };
  const get = (path: string) => fetchImpl(`${site.url}${path}`, { redirect: 'follow', signal: AbortSignal.timeout(12_000), headers: { 'User-Agent': 'OpcWorkbench/0.1 (site-health)' } });
  try {
    const t0 = Date.now();
    const home = await get('/');
    const html = await home.text();
    const ms = Date.now() - t0;
    const a = analyzeHtml(html);
    const [robots, sitemap] = await Promise.allSettled([get('/robots.txt'), get('/sitemap.xml')]);
    const robotsOk = robots.status === 'fulfilled' && robots.value.ok;
    let sitemapUrls: number | null = null;
    if (sitemap.status === 'fulfilled' && sitemap.value.ok) sitemapUrls = countSitemapUrls(await sitemap.value.text());
    return { ...base, reachable: home.ok, status: home.status, ms, ...a, prerendered: a.bodyTextChars >= 300, robotsOk, sitemapUrls };
  } catch (e) {
    return { ...base, error: redactText((e as Error).message, 80) };
  }
}

// ---------------------------------------------------------------- repos

export interface RepoState {
  siteId: string;
  name: string;
  exists: boolean;
  branch: string | null;
  lastCommitDate: string | null;
  lastCommitSubject: string | null;
  commits7d: number;
  commits30d: number;
  unpushed: number;
  dirtyFiles: number;
  localSitemapUrls: number | null;
}

type GitRunner = (cwd: string, args: string[]) => Promise<string>;

const runGit: GitRunner = (cwd, args) =>
  new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 6000, maxBuffer: 1024 * 1024 }, (err, stdout) => resolve(err ? '' : String(stdout).trim()));
  });

export async function readRepo(site: SiteConfig, git: GitRunner = runGit): Promise<RepoState> {
  const empty: RepoState = { siteId: site.id, name: site.name, exists: false, branch: null, lastCommitDate: null, lastCommitSubject: null, commits7d: 0, commits30d: 0, unpushed: 0, dirtyFiles: 0, localSitemapUrls: null };
  if (!site.repoPath || !existsSync(join(site.repoPath, '.git'))) return empty;
  const lines = (s: string) => (s ? s.split('\n').filter(Boolean).length : 0);
  const [branch, last, c7, c30, ahead, dirty] = await Promise.all([
    git(site.repoPath, ['branch', '--show-current']),
    git(site.repoPath, ['log', '-1', '--format=%cs|%s']),
    git(site.repoPath, ['log', '--since=7 days ago', '--oneline']),
    git(site.repoPath, ['log', '--since=30 days ago', '--oneline']),
    git(site.repoPath, ['log', '--oneline', '@{u}..']),
    git(site.repoPath, ['status', '--porcelain']),
  ]);
  const [date, ...subj] = last.split('|');
  let localSitemapUrls: number | null = null;
  try {
    localSitemapUrls = countSitemapUrls(readFileSync(join(site.repoPath, 'public', 'sitemap.xml'), 'utf8'));
  } catch {
    /* no local sitemap */
  }
  return {
    siteId: site.id,
    name: site.name,
    exists: true,
    branch: branch || null,
    lastCommitDate: date || null,
    lastCommitSubject: subj.length ? redactText(subj.join('|'), 90) : null,
    commits7d: lines(c7),
    commits30d: lines(c30),
    unpushed: lines(ahead),
    dirtyFiles: lines(dirty),
    localSitemapUrls,
  };
}

// ---------------------------------------------------------------- actions (rule based, explainable)

export type ActionSeverity = 'high' | 'medium' | 'low';

export interface PortfolioAction {
  id: string;
  severity: ActionSeverity;
  product: ProductId;
  title: string;
  why: string;
}

export interface ActionInputs {
  sites: SiteHealth[];
  repos: RepoState[];
  hygiene: Hygiene | null;
  contentBacklog?: { draftBacklog: number; staleDrafts: number } | null;
  agentSuccess?: Array<{ id: string; successRate7d: number | null }> | null;
  /** 社群会员（content 线的私域社群指标）：有效/过期人数与续期收入 */
  membership?: { valid: number | null; expired: number | null; renewIncome: number | null; totalIncome: number | null } | null;
}

export function buildActions(inp: ActionInputs): PortfolioAction[] {
  const out: PortfolioAction[] = [];
  const unpushed = inp.repos.filter((r) => r.exists && r.unpushed > 0);
  if (unpushed.length) {
    const total = unpushed.reduce((a, r) => a + r.unpushed, 0);
    out.push({
      id: 'push-unpushed',
      severity: 'high',
      product: 'other',
      title: `推送并部署 ${total} 个未推送的提交（${unpushed.map((r) => `${r.name} ${r.unpushed}`).join('、')}）`,
      why: '这些改动只在本机，线上看不到；这是投入最小、见效最快的一步。',
    });
  }
  for (const r of inp.repos) {
    const live = inp.sites.find((s) => s.id === r.siteId);
    if (r.exists && live?.sitemapUrls != null && r.localSitemapUrls != null && live.sitemapUrls < r.localSitemapUrls) {
      out.push({
        id: `sitemap-${r.siteId}`,
        severity: 'high',
        product: live.product,
        title: `${r.name} 线上 sitemap 只有 ${live.sitemapUrls} 个 URL，本地已有 ${r.localSitemapUrls} 个`,
        why: '说明有页面还没上线，搜索引擎看不到；发布出去才可能有自然流量。',
      });
    } else if (live?.sitemapUrls != null && live.sitemapUrls <= 2) {
      out.push({ id: `sitemap-thin-${live.id}`, severity: 'medium', product: live.product, title: `${live.name} 的 sitemap 仅 ${live.sitemapUrls} 个 URL`, why: '没有可被收录的内容页，几乎没有自然搜索流量。' });
    }
  }
  for (const s of inp.sites) {
    if (!s.reachable) out.push({ id: `down-${s.id}`, severity: 'high', product: s.product, title: `${s.name} 无法访问`, why: s.error || `HTTP ${s.status}` });
    else if (s.prerendered === false) out.push({ id: `spa-${s.id}`, severity: 'medium', product: s.product, title: `${s.name} 首页 HTML 几乎没有正文（疑似纯前端渲染）`, why: '爬虫拿不到内容，是“搜索引擎不收录”的典型原因；需要预渲染/SSR。' });
  }
  const h = inp.hygiene;
  if (h) {
    if (h.autoDrafts >= 50) out.push({ id: 'board-drafts', severity: 'medium', product: 'content', title: `任务看板里有 ${h.autoDrafts} 条自动稿件，占 ${Math.round((h.autoDrafts / (h.autoDrafts + h.realTasks)) * 100)}%`, why: '它们已在内容管理库里，留在任务看板只会淹没真正的任务；建议批量归档。' });
    if ((h.withoutPriorityPct ?? 0) >= 80 || (h.withoutDuePct ?? 0) >= 80) out.push({ id: 'board-hygiene', severity: 'medium', product: 'other', title: `在办任务缺少优先级（${h.withoutPriorityPct}%）和截止日期（${h.withoutDuePct}%）`, why: '没有优先级和截止日期，看板无法回答“今天先做什么”。' });
    if (h.doing > 8) out.push({ id: 'board-wip', severity: 'medium', product: 'other', title: `同时「Doing」的任务有 ${h.doing} 个`, why: '一个人同时推进太多，容易都做不完；建议在办不超过 3–5 个。' });
    if (h.staleDoing > 0) out.push({ id: 'board-stale', severity: 'low', product: 'other', title: `${h.staleDoing} 个「Doing」任务超过 14 天没更新`, why: '要么推进、要么改回 TO DO 或归档，别让它们占着在办名额。' });
  }
  if (inp.contentBacklog && inp.contentBacklog.staleDrafts >= 30) {
    out.push({ id: 'content-backlog', severity: 'medium', product: 'content', title: `内容草稿积压 ${inp.contentBacklog.draftBacklog} 篇（${inp.contentBacklog.staleDrafts} 篇超 3 天未处理）`, why: '产出远大于消化；先清旧稿并限量选题，再谈提高产量。' });
  }
  const m = inp.membership;
  if (m && m.valid != null && m.expired != null && m.expired >= 20 && m.expired >= m.valid) {
    const pct = m.totalIncome && m.renewIncome != null ? Math.round((m.renewIncome / m.totalIncome) * 100) : null;
    out.push({
      id: 'membership-renewal',
      severity: 'medium',
      product: 'content',
      title: `社群 ${m.valid + m.expired} 人里只有 ${m.valid} 人在有效期内（${m.expired} 人已过期）${pct != null ? `，续期收入只占累计收入的 ${pct}%` : ''}`,
      why: '续期是付费社群收入的缺口：设一个较低的续期折扣、给到期成员发续期提醒或优惠券、写一篇“续期亮点”文案。',
    });
  }
  for (const a of inp.agentSuccess ?? []) {
    if (a.successRate7d != null && a.successRate7d < 0.8) {
      out.push({ id: `agent-${a.id}`, severity: 'medium', product: 'other', title: `${a.id} 近 7 天成功率只有 ${Math.round(a.successRate7d * 100)}%`, why: '自动化不稳定会让“省人力”打折；先处理模型繁忙与超时。' });
    }
  }
  const rank: Record<ActionSeverity, number> = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

// ---------------------------------------------------------------- service

export interface PortfolioOverview {
  generatedAt: string;
  notion: { configured: boolean; ok: boolean; error?: string; totalPages: number };
  products: ProductTaskStats[];
  hygiene: Hygiene | null;
  sites: SiteHealth[];
  repos: RepoState[];
  actions: PortfolioAction[];
}

export interface PortfolioExtras {
  contentBacklog?: ActionInputs['contentBacklog'];
  agentSuccess?: ActionInputs['agentSuccess'];
  membership?: ActionInputs['membership'];
}

export class ProductPortfolioService {
  private cache: { at: number; value: PortfolioOverview } | null = null;

  constructor(
    private readonly notion: NotionConfig,
    private readonly config: PortfolioConfig = defaultPortfolioConfig(),
    private readonly cacheMs = 300_000,
    private readonly deps: { fetchImpl?: typeof fetch; git?: GitRunner } = {},
  ) {}

  async getOverview(extras: PortfolioExtras = {}, force = false): Promise<PortfolioOverview> {
    const now = Date.now();
    if (!force && this.cache && now - this.cache.at < this.cacheMs) {
      return { ...this.cache.value, actions: buildActions({ sites: this.cache.value.sites, repos: this.cache.value.repos, hygiene: this.cache.value.hygiene, ...extras }) };
    }
    if (demoMode()) {
      // 演示模式：虚构任务 / 站点体检 / 仓库状态，绝不打 Notion、HTTP 或 git。
      const tasks = demoTasks(now);
      const stats = buildTaskStats(tasks, { now, staleDoingDays: this.config.staleDoingDays });
      const sites = demoPortfolioSites(this.config.sites);
      const repos = demoPortfolioRepos(this.config.sites, now);
      const value: PortfolioOverview = {
        generatedAt: new Date(now).toISOString(),
        notion: { configured: true, ok: true, totalPages: tasks.length },
        products: stats.products,
        hygiene: stats.hygiene,
        sites,
        repos,
        actions: [],
      };
      value.actions = buildActions({ sites, repos, hygiene: stats.hygiene, ...extras });
      this.cache = { at: now, value };
      return value;
    }
    const fetchImpl = this.deps.fetchImpl ?? fetch;
    const [sites, repos, tasks] = await Promise.all([
      Promise.all(this.config.sites.map((s) => checkSite(s, fetchImpl))),
      Promise.all(this.config.sites.map((s) => readRepo(s, this.deps.git))),
      (async (): Promise<{ ok: boolean; error?: string; tasks: TaskLite[] }> => {
        if (!this.notion.token || !this.config.taskDataSourceId) return { ok: false, error: '未配置 NOTION_API_KEY / NOTION_TASK_DATA_SOURCE_ID（在 backend/.env.local 中设置）', tasks: [] };
        try {
          return { ok: true, tasks: await fetchTasks(this.notion, this.config.taskDataSourceId, fetchImpl) };
        } catch (e) {
          return { ok: false, error: redactText(`读取任务看板失败：${(e as Error).message}`, 120), tasks: [] };
        }
      })(),
    ]);
    const stats = tasks.ok ? buildTaskStats(tasks.tasks, { now, staleDoingDays: this.config.staleDoingDays }) : { products: buildTaskStats([], { now }).products, hygiene: null };
    const value: PortfolioOverview = {
      generatedAt: new Date(now).toISOString(),
      notion: { configured: Boolean(this.notion.token && this.config.taskDataSourceId), ok: tasks.ok, error: tasks.error, totalPages: tasks.tasks.length },
      products: stats.products,
      hygiene: stats.hygiene,
      sites,
      repos,
      actions: [],
    };
    value.actions = buildActions({ sites, repos, hygiene: stats.hygiene, ...extras });
    this.cache = { at: now, value };
    return value;
  }
}
