import Database from 'better-sqlite3';
import { redactText } from './redact';
import { politePause, type CollectGate, type Site } from './collectGate';
import { demoMode } from './demoData';

/**
 * Business metrics (traffic / members / revenue) per product line.
 *
 * Values come from two places:
 *  - "auto": collected read-only — 私域社群 (知识星球) and 公众号 / 小红书创作中心 via the logged-in 9222 Chrome;
 *  - "manual": typed in by the owner from backends that have no usable API.
 * Everything is stored in a private local SQLite file; nothing is ever written to an external system.
 */

export type MetricLine = 'content' | 'xhs' | 'demo';
export type MetricSource = 'auto:zsxq' | 'auto:wechat' | 'auto:xhs' | 'manual';

export interface MetricDef {
  id: string;
  label: string;
  line: MetricLine;
  unit: string;
  source: MetricSource;
  hint: string;
  /** 越高越好；用于决定变化量的颜色 */
  higherIsBetter: boolean;
  /** 建议多久更新一次（天），超过则提示“该更新了” */
  staleAfterDays: number;
}

export const METRICS: MetricDef[] = [
  // ---- 公众号业务（content）：私域社群 + 公众号，都是通过已登录的 9222 Chrome 只读采集 ----
  { id: 'zsxq_members', label: '社群在籍成员', line: 'content', unit: '人', source: 'auto:zsxq', hint: '私域社群当前有效成员数（自动采集，数据源：知识星球后台）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'zsxq_expired', label: '社群已过期成员', line: 'content', unit: '人', source: 'auto:zsxq', hint: '已到期未续费的成员数（自动采集）；越少越好', higherIsBetter: false, staleAfterDays: 2 },
  { id: 'zsxq_topics', label: '社群主题总数', line: 'content', unit: '条', source: 'auto:zsxq', hint: '社群里累计的主题数（自动采集），反映内容产出', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'zsxq_income_month', label: '社群本月收入', line: 'content', unit: '元', source: 'auto:zsxq', hint: '社群后台“收入数据”里的本月收入（自动采集；需要登录账号有查看收入权限）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'zsxq_income_year', label: '社群今年收入', line: 'content', unit: '元', source: 'auto:zsxq', hint: '社群后台“收入数据”里的今年收入（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'zsxq_income_total', label: '社群累计收入', line: 'content', unit: '元', source: 'auto:zsxq', hint: '社群后台“收入数据”里的累计收入（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'zsxq_renew_income', label: '社群续期收入（累计）', line: 'content', unit: '元', source: 'auto:zsxq', hint: '累计收入里来自续期的部分；占比低说明续期是缺口（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'zsxq_valid_members', label: '社群有效期内成员', line: 'content', unit: '人', source: 'auto:zsxq', hint: '当前还在有效期内（未过期）的成员数；总成员里包含已过期但还没退出的人（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'zsxq_preview_visits', label: '社群预览页访问（近30天）', line: 'content', unit: '人', source: 'auto:zsxq', hint: '近 30 天社群外用户访问付费预览页的人数，是拉新的流量入口（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'zsxq_join_rate', label: '社群付费转化率（30日）', line: 'content', unit: '%', source: 'auto:zsxq', hint: '预览页访问 → 成功付费的比例（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'wechat_followers', label: '公众号总用户数', line: 'content', unit: '人', source: 'auto:wechat', hint: '公众号后台首页的“总用户数”（自动采集，需要 9222 Chrome 保持登录公众号）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'wechat_new_yesterday', label: '公众号昨日新增关注', line: 'content', unit: '人', source: 'auto:wechat', hint: '公众号后台首页的“昨日新增关注”（自动采集，按统计日期记录）', higherIsBetter: true, staleAfterDays: 3 },
  { id: 'wechat_reads_yesterday', label: '公众号昨日阅读人数', line: 'content', unit: '人', source: 'auto:wechat', hint: '公众号后台首页的“昨日阅读(人)”（自动采集，按统计日期记录）', higherIsBetter: true, staleAfterDays: 3 },
  { id: 'wechat_shares_yesterday', label: '公众号昨日分享人数', line: 'content', unit: '人', source: 'auto:wechat', hint: '公众号后台首页的“昨日分享(人)”（自动采集，按统计日期记录）', higherIsBetter: true, staleAfterDays: 3 },
  { id: 'wechat_articles', label: '公众号原创文章数', line: 'content', unit: '篇', source: 'auto:wechat', hint: '公众号后台首页的“原创内容”累计篇数（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  // ---- 小红书业务（xhs）：创作服务平台首页的汇总数字 ----
  { id: 'xhs_followers', label: '小红书粉丝数', line: 'xhs', unit: '人', source: 'auto:xhs', hint: '小红书创作服务平台首页的“粉丝数”（自动采集，需要 9222 Chrome 保持登录 creator.xiaohongshu.com）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_likes_collects', label: '小红书获赞与收藏', line: 'xhs', unit: '次', source: 'auto:xhs', hint: '账号累计的获赞与收藏（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_impressions_7d', label: '小红书曝光（近 7 日）', line: 'xhs', unit: '次', source: 'auto:xhs', hint: '创作中心“笔记数据总览”近 7 日的曝光数；数据有一天左右延迟（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_views_7d', label: '小红书观看（近 7 日）', line: 'xhs', unit: '次', source: 'auto:xhs', hint: '近 7 日的观看数（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_ctr_7d', label: '小红书封面点击率（近 7 日）', line: 'xhs', unit: '%', source: 'auto:xhs', hint: '近 7 日的封面点击率（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_likes_7d', label: '小红书点赞（近 7 日）', line: 'xhs', unit: '次', source: 'auto:xhs', hint: '近 7 日的点赞数（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_collects_7d', label: '小红书收藏（近 7 日）', line: 'xhs', unit: '次', source: 'auto:xhs', hint: '近 7 日的收藏数；收藏高说明内容有长期价值（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_comments_7d', label: '小红书评论（近 7 日）', line: 'xhs', unit: '条', source: 'auto:xhs', hint: '近 7 日的评论数（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_shares_7d', label: '小红书分享（近 7 日）', line: 'xhs', unit: '次', source: 'auto:xhs', hint: '近 7 日的分享数（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_net_followers_7d', label: '小红书净涨粉（近 7 日）', line: 'xhs', unit: '人', source: 'auto:xhs', hint: '近 7 日的净涨粉（新增关注 − 取消关注，自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  { id: 'xhs_profile_visits_7d', label: '小红书主页访客（近 7 日）', line: 'xhs', unit: '人', source: 'auto:xhs', hint: '近 7 日的主页访客；从笔记走到主页，是转化链路的第一步（自动采集）', higherIsBetter: true, staleAfterDays: 2 },
  // ---- 示例产品（demo）：手动录入，把你自己的产品指标填进来 ----
  { id: 'demo_visitors', label: '本周访问量', line: 'demo', unit: '次', source: 'manual', hint: '你的网站 / 产品本周的访问量（手动录入）', higherIsBetter: true, staleAfterDays: 8 },
  { id: 'demo_users', label: '注册用户 / 会员数', line: 'demo', unit: '人', source: 'manual', hint: '产品的注册用户或付费会员数（手动录入）', higherIsBetter: true, staleAfterDays: 8 },
  { id: 'demo_revenue', label: '本月收入', line: 'demo', unit: '元', source: 'manual', hint: '产品本月的收入合计（手动录入）', higherIsBetter: true, staleAfterDays: 8 },
];

const BY_ID = new Map(METRICS.map((m) => [m.id, m] as const));
const DAY = 86_400_000;

export interface MetricEntry {
  date: string;
  metric: string;
  value: number;
  origin: 'auto' | 'manual';
  note: string | null;
}

export class MetricsError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export function localDateKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function validateEntry(input: { date?: unknown; metric?: unknown; value?: unknown; note?: unknown }, now = Date.now()): MetricEntry {
  const def = typeof input.metric === 'string' ? BY_ID.get(input.metric) : undefined;
  if (!def) throw new MetricsError('UNKNOWN_METRIC', '未知指标');
  const date = String(input.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw new MetricsError('BAD_DATE', '日期格式应为 YYYY-MM-DD');
  if (date > localDateKey(now + DAY)) throw new MetricsError('FUTURE_DATE', '日期不能是未来');
  if (date < localDateKey(now - 800 * DAY)) throw new MetricsError('OLD_DATE', '日期太久远');
  const value = typeof input.value === 'string' && input.value.trim() !== '' ? Number(input.value) : input.value;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new MetricsError('BAD_VALUE', '数值无效');
  if (value < 0 || value > 1e9) throw new MetricsError('BAD_VALUE', '数值超出范围');
  const note = typeof input.note === 'string' && input.note.trim() ? redactText(input.note.trim(), 120) : null;
  return { date, metric: def.id, value: Math.round(value * 100) / 100, origin: 'manual', note };
}

export class MetricsStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`CREATE TABLE IF NOT EXISTS business_metrics (
      date TEXT NOT NULL,
      metric TEXT NOT NULL,
      value REAL NOT NULL,
      origin TEXT NOT NULL,
      note TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (date, metric)
    )`);
  }

  upsert(e: MetricEntry): void {
    this.db
      .prepare(
        `INSERT INTO business_metrics (date, metric, value, origin, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(date, metric) DO UPDATE SET value = excluded.value, origin = excluded.origin, note = excluded.note, updated_at = excluded.updated_at`,
      )
      .run(e.date, e.metric, e.value, e.origin, e.note, new Date().toISOString());
  }

  series(metric: string, limit = 12): Array<{ date: string; value: number; origin: string; note: string | null }> {
    const rows = this.db
      .prepare('SELECT date, value, origin, note FROM business_metrics WHERE metric = ? ORDER BY date DESC LIMIT ?')
      .all(metric, limit) as Array<{ date: string; value: number; origin: string; note: string | null }>;
    return rows.reverse();
  }

  close(): void {
    this.db.close();
  }
}

export interface MetricView {
  id: string;
  label: string;
  line: MetricLine;
  unit: string;
  source: MetricSource;
  hint: string;
  higherIsBetter: boolean;
  latest: { date: string; value: number; origin: string; note: string | null } | null;
  previous: { date: string; value: number } | null;
  delta: number | null;
  ageDays: number | null;
  stale: boolean;
  series: Array<{ date: string; value: number }>;
}

export interface MetricsOverview {
  generatedAt: string;
  metrics: MetricView[];
}

export function buildMetricsOverview(store: MetricsStore, now = Date.now()): MetricsOverview {
  const todayMs = Date.parse(`${localDateKey(now)}T00:00:00Z`);
  const metrics = METRICS.map<MetricView>((m) => {
    const series = store.series(m.id, 35);
    const latest = series.length ? series[series.length - 1] : null;
    const previous = series.length > 1 ? series[series.length - 2] : null;
    const ageDays = latest ? Math.max(0, Math.round((todayMs - Date.parse(`${latest.date}T00:00:00Z`)) / DAY)) : null;
    return {
      id: m.id,
      label: m.label,
      line: m.line,
      unit: m.unit,
      source: m.source,
      hint: m.hint,
      higherIsBetter: m.higherIsBetter,
      latest,
      previous: previous ? { date: previous.date, value: previous.value } : null,
      delta: latest && previous ? Math.round((latest.value - previous.value) * 100) / 100 : null,
      ageDays,
      stale: ageDays == null || ageDays > m.staleAfterDays,
      series: series.map((s) => ({ date: s.date, value: s.value })),
    };
  });
  return { generatedAt: new Date(now).toISOString(), metrics };
}

// ---------------------------------------------------------------- 知识星球（通过已登录的 9222 Chrome，只读）

export interface ZsxqIncome {
  totalYuan: number;
  monthYuan: number;
  yearYuan: number;
  renewTotalYuan: number;
  validMembers: number | null;
  previewVisits30d: number | null;
  joinRate30d: number | null;
}

export interface ZsxqSnapshot {
  /** 收入数据只有星主/合伙人/管理员能看；没权限或接口失败时为 null，并在 incomeError 里说明，不影响成员数等其他指标 */
  income?: ZsxqIncome | null;
  incomeError?: string | null;
  members: number;
  topics: number;
  digests: number;
  files: number;
  expired: number;
  priceYuan: number | null;
}

export function parseZsxq(group: unknown, stats: unknown): ZsxqSnapshot {
  const g = (group as { resp_data?: { group?: Record<string, any> } })?.resp_data?.group;
  const s = (stats as { resp_data?: Record<string, any> })?.resp_data;
  const members = g?.statistics?.members?.count;
  const topics = g?.statistics?.topics?.topics_count ?? s?.topics_count;
  if (typeof members !== 'number' || typeof topics !== 'number') throw new MetricsError('ZSXQ_PARSE', '星球返回的数据格式不符合预期');
  const amount = g?.policies?.payment?.amount;
  return {
    members,
    topics,
    digests: Number(g?.statistics?.topics?.digests_count ?? s?.digests_count ?? 0),
    files: Number(g?.statistics?.files?.count ?? 0),
    expired: Number(s?.privileged?.expired_count ?? 0),
    priceYuan: typeof amount === 'number' ? amount / 100 : null,
  };
}

const yuan = (fen: unknown): number | null => (typeof fen === 'number' && Number.isFinite(fen) ? Math.round(fen) / 100 : null);

/** Amounts in the dashboard API are in fen; only aggregate numbers are read (never the per-member report). */
export function parseZsxqIncome(overview: unknown, members: unknown, preview: unknown): ZsxqIncome {
  const inc = (overview as { resp_data?: { overview?: { incomes?: Record<string, Record<string, unknown>> } } })?.resp_data?.overview?.incomes;
  const total = yuan(inc?.total?.total_net_amount);
  const month = yuan(inc?.total?.this_month_net_amount);
  if (total == null || month == null) throw new MetricsError('ZSXQ_INCOME_PARSE', '星球收入数据的格式不符合预期');
  const funnel = (preview as { resp_data?: { funnel?: Record<string, unknown> } })?.resp_data?.funnel;
  const valid = (members as { resp_data?: { overview?: { analysis?: { weekly_active_funnel?: { unexpired_count?: unknown } } } } })?.resp_data?.overview?.analysis?.weekly_active_funnel?.unexpired_count;
  return {
    totalYuan: total,
    monthYuan: month,
    yearYuan: yuan(inc?.total?.this_year_net_amount) ?? 0,
    renewTotalYuan: yuan(inc?.renewal_fee?.total_net_amount) ?? 0,
    validMembers: typeof valid === 'number' ? valid : null,
    previewVisits30d: typeof funnel?.visited_count === 'number' ? funnel.visited_count : null,
    joinRate30d: typeof funnel?.completion_rate === 'number' ? funnel.completion_rate : null,
  };
}

type Cdp = { evaluate<T>(expr: string): Promise<T> };

/** Opens a short-lived tab in the CDP Chrome, runs `fn`, then closes the tab. Only the tab's own origin session is used. */
export async function withCdpTab<T>(cdpUrl: string, url: string, fn: (cdp: Cdp) => Promise<T>, fetchImpl: typeof fetch = fetch): Promise<T> {
  const res = await fetchImpl(`${cdpUrl}/json/new?${encodeURIComponent(url)}`, { method: 'PUT', signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new MetricsError('CDP_UNAVAILABLE', '无法连接 9222 Chrome');
  const tab = (await res.json()) as { id: string; webSocketDebuggerUrl: string };
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new MetricsError('CDP_UNAVAILABLE', '连接浏览器标签超时')), 8000);
      ws.onopen = () => { clearTimeout(t); resolve(); };
      ws.onerror = () => { clearTimeout(t); reject(new MetricsError('CDP_UNAVAILABLE', '连接浏览器标签失败')); };
    });
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as { id?: number; result?: any; error?: { message: string } };
      if (msg.id == null) return;
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    };
    const cdp: Cdp = {
      evaluate: <V,>(expression: string) =>
        new Promise<V>((resolve, reject) => {
          const id = ++seq;
          const t = setTimeout(() => { pending.delete(id); reject(new Error('evaluate timeout')); }, 30_000);
          pending.set(id, { resolve: (r) => { clearTimeout(t); resolve(r?.result?.value as V); }, reject: (e) => { clearTimeout(t); reject(e); } });
          ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
        }),
    };
    return await fn(cdp);
  } finally {
    try { ws.close(); } catch { /* ignore */ }
    await fetchImpl(`${cdpUrl}/json/close/${tab.id}`, { signal: AbortSignal.timeout(5000) }).catch(() => undefined);
  }
}

/** The CDP browser used for auto-collection is opt-in: with no WORKBENCH_CDP_URL the collectors stay "未配置" and never touch any local session. */
export function cdpUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env.WORKBENCH_CDP_URL?.trim() || env.OPENCLAW_CDP_URL?.trim() || env.CDP_URL?.trim() || '';
}

export interface ZsxqCollectorConfig {
  cdpUrl: string;
  groupId: string;
}

export function defaultZsxqConfig(env: NodeJS.ProcessEnv = process.env): ZsxqCollectorConfig {
  return { cdpUrl: cdpUrlFromEnv(env), groupId: (env.ZSXQ_GROUP_ID || '').replace(/\D/g, '') };
}

export async function collectZsxq(cfg: ZsxqCollectorConfig = defaultZsxqConfig(), fetchImpl: typeof fetch = fetch): Promise<ZsxqSnapshot> {
  if (!cfg.cdpUrl) throw new MetricsError('BROWSER_NOT_CONFIGURED', '未配置采集浏览器（在 backend/.env.local 设置 WORKBENCH_CDP_URL）');
  if (!/^\d{6,20}$/.test(cfg.groupId)) throw new MetricsError('BAD_CONFIG', '未配置 ZSXQ_GROUP_ID（在 backend/.env.local 中设置你的社群群 ID）');
  return withCdpTab(
    cfg.cdpUrl,
    `https://wx.zsxq.com/group/${cfg.groupId}`,
    async (cdp) => {
      for (let i = 0; i < 25; i += 1) {
        const ready = await cdp.evaluate<string>('location.origin + "|" + document.readyState').catch(() => '');
        if (ready.startsWith('https://wx.zsxq.com|') && !ready.endsWith('|loading')) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
      await new Promise((r) => setTimeout(r, 2500));
      const call = (path: string) =>
        cdp.evaluate<{ ok: boolean; json: unknown } | null>(
          `fetch('https://api.zsxq.com${path}', { credentials: 'include' }).then(async (r) => { try { const j = await r.json(); return { ok: j && j.succeeded === true, json: j }; } catch (e) { return { ok: false, json: null }; } })`,
        );
      let group: { ok: boolean; json: unknown } | null = null;
      let stats: { ok: boolean; json: unknown } | null = null;
      for (let i = 0; i < 3; i += 1) {
        group = await call(`/v2/groups/${cfg.groupId}`);
        stats = await call(`/v2/groups/${cfg.groupId}/statistics`);
        if (group?.ok && stats?.ok) break;
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (!group?.ok) {
        if ((group?.json as { code?: number } | null)?.code === 1059) throw new MetricsError('ZSXQ_RATE_LIMITED', '知识星球返回了“访问太频繁”（1059），自动读取先暂停一段时间');
        throw new MetricsError('ZSXQ_NOT_LOGGED_IN', '读取星球数据失败：可能未登录或被风控，请在 9222 Chrome 里确认已登录知识星球');
      }
      const snap = parseZsxq(group.json, stats?.ok ? stats.json : null);
      const dash = `/v2/dashboard/groups/${cfg.groupId}`;
      try {
        let overview: { ok: boolean; json: unknown } | null = null;
        let membersOv: { ok: boolean; json: unknown } | null = null;
        let preview: { ok: boolean; json: unknown } | null = null;
        for (let i = 0; i < 3; i += 1) {
          overview = await call(`${dash}/incomes/overview`);
          if (overview?.ok) break;
          await new Promise((r) => setTimeout(r, 2500));
        }
        if (!overview?.ok) throw new MetricsError('ZSXQ_INCOME_DENIED', '读不到星球收入数据：登录的账号需要是星主、合伙人或管理员，并在星球后台开放“查看收入”权限');
        membersOv = await call(`${dash}/members/overview`);
        preview = await call(`${dash}/conversion_rates/group_preview_view/funnel`);
        snap.income = parseZsxqIncome(overview.json, membersOv?.ok ? membersOv.json : null, preview?.ok ? preview.json : null);
      } catch (e) {
        snap.income = null;
        snap.incomeError = e instanceof MetricsError ? e.message : '读取星球收入数据失败';
      }
      return snap;
    },
    fetchImpl,
  );
}

export function zsxqEntries(snap: ZsxqSnapshot, now = Date.now()): MetricEntry[] {
  const date = localDateKey(now);
  const mk = (metric: string, value: number): MetricEntry => ({ date, metric, value, origin: 'auto', note: null });
  const out = [mk('zsxq_members', snap.members), mk('zsxq_expired', snap.expired), mk('zsxq_topics', snap.topics)];
  const i = snap.income;
  if (i) {
    out.push(mk('zsxq_income_total', i.totalYuan), mk('zsxq_income_month', i.monthYuan), mk('zsxq_income_year', i.yearYuan), mk('zsxq_renew_income', i.renewTotalYuan));
    if (i.validMembers != null) out.push(mk('zsxq_valid_members', i.validMembers));
    if (i.previewVisits30d != null) out.push(mk('zsxq_preview_visits', i.previewVisits30d));
    if (i.joinRate30d != null) out.push(mk('zsxq_join_rate', i.joinRate30d));
  }
  return out;
}

// ---------------------------------------------------------------- 公众号（通过已登录的 9222 Chrome，只读页面上的汇总数字）

export interface WechatSnapshot {
  followers: number;
  /** 公众号偶尔会显示“数据统计存在延时”，此时昨日数据为 null，只记录总用户数 */
  readers: number | null;
  shares: number | null;
  newFollowers: number | null;
  articles: number | null;
  /** 页面标注的“昨日”统计日期（YYYY-MM-DD），可能为 null */
  statDate: string | null;
}

const toNum = (v: string | undefined) => (v == null ? null : Number(v.replace(/,/g, '')));

export function parseWechatText(text: string, now = Date.now()): WechatSnapshot {
  const grab = (re: RegExp) => toNum(re.exec(text)?.[1]);
  const followers = grab(/总用户数\s*([\d,]+)/);
  const readers = grab(/昨日阅读[（(]人[）)]\s*([\d,]+)/);
  const shares = grab(/昨日分享[（(]人[）)]\s*([\d,]+)/);
  const newFollowers = grab(/昨日新增关注[（(]人[）)]\s*([\d,]+)/);
  if (followers == null) throw new MetricsError('WECHAT_PARSE', '公众号首页的数据结构和预期不一致（页面可能改版）');
  let statDate: string | null = null;
  const m = /数据统计时间[:：]\s*(\d{1,2})月(\d{1,2})日/.exec(text);
  if (m) {
    const nowD = new Date(now);
    const month = Number(m[1]);
    const year = month > nowD.getMonth() + 1 + 1 ? nowD.getFullYear() - 1 : nowD.getFullYear();
    statDate = `${year}-${String(month).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`;
  }
  return { followers, readers, shares, newFollowers, articles: grab(/原创内容\s*([\d,]+)/), statDate };
}

export interface WechatCollectorConfig {
  cdpUrl: string;
}

export function defaultWechatConfig(env: NodeJS.ProcessEnv = process.env): WechatCollectorConfig {
  return { cdpUrl: cdpUrlFromEnv(env) };
}

/** Reads only the dashboard's visible summary numbers; the page's embedded session data and tokens never leave the tab. */
export async function collectWechat(cfg: WechatCollectorConfig = defaultWechatConfig(), fetchImpl: typeof fetch = fetch): Promise<WechatSnapshot> {
  if (!cfg.cdpUrl) throw new MetricsError('BROWSER_NOT_CONFIGURED', '未配置采集浏览器（在 backend/.env.local 设置 WORKBENCH_CDP_URL）');
  const text = await withCdpTab(
    cfg.cdpUrl,
    'https://mp.weixin.qq.com/',
    async (cdp) => {
      let last = '';
      for (let i = 0; i < 30; i += 1) {
        last = (await cdp.evaluate<string>('document.readyState + "|" + location.pathname + "|" + (document.body ? document.body.innerText.slice(0, 6000) : "")').catch(() => '')) || '';
        const ready = last.includes('总用户数') && (last.includes('昨日新增关注') || last.includes('统计存在延时') || i >= 8);
        if (ready) return last.split('|').slice(2).join('|');
        if (i >= 8 && last.startsWith('complete|') && /扫码登录|使用账号登录|请使用微信扫码/.test(last)) throw new MetricsError('WECHAT_NOT_LOGGED_IN', '公众号未登录，请在 9222 Chrome 里扫码登录 mp.weixin.qq.com');
        await new Promise((r) => setTimeout(r, 1000));
      }
      throw new MetricsError('WECHAT_TIMEOUT', '等待公众号首页加载超时（可能未登录）');
    },
    fetchImpl,
  );
  return parseWechatText(text);
}

export function wechatEntries(snap: WechatSnapshot, now = Date.now()): MetricEntry[] {
  const today = localDateKey(now);
  const stat = snap.statDate ?? localDateKey(now - DAY);
  const mk = (metric: string, value: number, date: string): MetricEntry => ({ date, metric, value, origin: 'auto', note: null });
  const out = [mk('wechat_followers', snap.followers, today)];
  if (snap.newFollowers != null) out.push(mk('wechat_new_yesterday', snap.newFollowers, stat));
  if (snap.readers != null) out.push(mk('wechat_reads_yesterday', snap.readers, stat));
  if (snap.shares != null) out.push(mk('wechat_shares_yesterday', snap.shares, stat));
  if (snap.articles != null) out.push(mk('wechat_articles', snap.articles, today));
  return out;
}

// ---------------------------------------------------------------- 小红书创作服务平台（通过已登录的 9222 Chrome，只读首页上的汇总数字）

export interface XhsSnapshot {
  followers: number | null;
  likesAndCollects: number | null;
  /** 页面上“统计周期”的起止（MM-DD），例如 10-27 至 11-02 */
  periodFrom: string | null;
  periodTo: string | null;
  impressions: number;
  views: number | null;
  ctrPct: number | null;
  likes: number | null;
  comments: number | null;
  collects: number | null;
  shares: number | null;
  netFollowers: number | null;
  profileVisits: number | null;
  /** “数据最后更新时间”，例如 2026-11-03 17:00 */
  updatedAt: string | null;
}

export function parseXhsText(text: string): XhsSnapshot {
  const t = text.replace(/\s+/g, ' ');
  const grab = (re: RegExp) => toNum(re.exec(t)?.[1]);
  const impressions = grab(/曝光数\s*([\d,]+)/);
  if (impressions == null) throw new MetricsError('XHS_PARSE', '小红书创作中心首页的数据结构和预期不一致（页面可能改版）');
  const account0 = grab(/([\d,]+)\s*粉丝数/) === 0 && grab(/([\d,]+)\s*获赞与收藏/) === 0;
  const period = /统计周期\s*(\d{2}-\d{2})\s*至\s*(\d{2}-\d{2})/.exec(t);
  return {
    // 账号信息还没加载出来时页面会显示 0：粉丝数和获赞收藏同时是 0 就当作没有读到
    followers: account0 ? null : grab(/([\d,]+)\s*粉丝数/),
    likesAndCollects: account0 ? null : grab(/([\d,]+)\s*获赞与收藏/),
    periodFrom: period?.[1] ?? null,
    periodTo: period?.[2] ?? null,
    impressions,
    views: grab(/观看数\s*([\d,]+)/),
    ctrPct: grab(/封面点击率\s*([\d.]+)%/),
    likes: grab(/点赞数\s*([\d,]+)/),
    comments: grab(/评论数\s*([\d,]+)/),
    collects: grab(/收藏数\s*([\d,]+)/),
    shares: grab(/分享数\s*([\d,]+)/),
    netFollowers: grab(/净涨粉\s*(-?[\d,]+)/),
    profileVisits: grab(/主页访客\s*([\d,]+)/),
    updatedAt: /数据最后更新时间\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2})/.exec(t)?.[1] ?? null,
  };
}

export interface XhsCollectorConfig {
  cdpUrl: string;
}

export function defaultXhsConfig(env: NodeJS.ProcessEnv = process.env): XhsCollectorConfig {
  return { cdpUrl: cdpUrlFromEnv(env) };
}

/** 只读首页上显示的汇总数字；不调用任何发布、编辑、私信接口，也不读取页面里的登录信息。 */
export async function collectXhs(cfg: XhsCollectorConfig = defaultXhsConfig(), fetchImpl: typeof fetch = fetch): Promise<XhsSnapshot> {
  if (!cfg.cdpUrl) throw new MetricsError('BROWSER_NOT_CONFIGURED', '未配置采集浏览器（在 backend/.env.local 设置 WORKBENCH_CDP_URL）');
  const text = await withCdpTab(
    cfg.cdpUrl,
    'https://creator.xiaohongshu.com/new/home',
    async (cdp) => {
      let last = '';
      for (let i = 0; i < 30; i += 1) {
        last = (await cdp.evaluate<string>('document.readyState + "|" + location.pathname + "|" + (document.body ? document.body.innerText.slice(0, 8000) : "")').catch(() => '')) || '';
        const [state, path] = last.split('|');
        if (last.includes('笔记数据总览') && last.includes('曝光数')) {
          // 账号信息（粉丝数等）是单独加载的，等它出来再读；等太久就按现有的读
          const body = last.split('|').slice(2).join('|');
          const followers = /([\d,]+)\s*粉丝数/.exec(body.replace(/\s+/g, ' '))?.[1];
          if ((followers && followers !== '0' && body.includes('数据最后更新时间')) || i >= 14) return body;
        } else if (/login/i.test(path ?? '') || (i >= 6 && state === 'complete' && /扫码登录|手机号登录|验证码登录|短信登录/.test(last) && !last.includes('笔记数据总览'))) throw new MetricsError('XHS_NOT_LOGGED_IN', '小红书创作中心未登录，请在 9222 Chrome 里登录 creator.xiaohongshu.com');
        if (/访问过于频繁|操作过于频繁|请稍后再试/.test(last)) throw new MetricsError('XHS_RATE_LIMITED', '小红书提示访问太频繁');
        await new Promise((r) => setTimeout(r, 1000));
      }
      throw new MetricsError('XHS_TIMEOUT', '等待小红书创作中心首页加载超时（可能未登录）');
    },
    fetchImpl,
  );
  return parseXhsText(text);
}

export function xhsEntries(snap: XhsSnapshot, now = Date.now()): MetricEntry[] {
  const date = localDateKey(now);
  const note = snap.periodFrom && snap.periodTo ? `统计周期 ${snap.periodFrom} 至 ${snap.periodTo}${snap.updatedAt ? `，数据更新于 ${snap.updatedAt}` : ''}` : null;
  const out: MetricEntry[] = [];
  const add = (metric: string, value: number | null, n: string | null = null) => {
    if (value != null && Number.isFinite(value)) out.push({ date, metric, value, origin: 'auto', note: n });
  };
  add('xhs_followers', snap.followers);
  add('xhs_likes_collects', snap.likesAndCollects);
  add('xhs_impressions_7d', snap.impressions, note);
  add('xhs_views_7d', snap.views, note);
  add('xhs_ctr_7d', snap.ctrPct, note);
  add('xhs_likes_7d', snap.likes, note);
  add('xhs_collects_7d', snap.collects, note);
  add('xhs_comments_7d', snap.comments, note);
  add('xhs_shares_7d', snap.shares, note);
  add('xhs_net_followers_7d', snap.netFollowers, note);
  add('xhs_profile_visits_7d', snap.profileVisits, note);
  return out;
}

export interface CollectStatus {
  running: boolean;
  /** false = 缺少必需配置（如 WORKBENCH_CDP_URL / ZSXQ_GROUP_ID），采集器不会运行 */
  configured: boolean;
  lastAt: string | null;
  lastError: string | null;
}

export type CollectorId = 'zsxq' | 'wechat' | 'xhs';
export type ZsxqCollector = (cfg: ZsxqCollectorConfig, fetchImpl: typeof fetch) => Promise<ZsxqSnapshot>;
export type WechatCollector = (cfg: WechatCollectorConfig, fetchImpl: typeof fetch) => Promise<WechatSnapshot>;
export type XhsCollector = (cfg: XhsCollectorConfig, fetchImpl: typeof fetch) => Promise<XhsSnapshot>;

/** auto=true 表示是自动触发的读取（打开页面、周报定时任务），会遵守“暂停自动读取”；手动点按钮不受限 */
export interface CollectOpts {
  auto?: boolean;
}

const SITE_OF: Partial<Record<CollectorId, Site>> = { zsxq: 'zsxq', wechat: 'wechat', xhs: 'xhs' };

export class BusinessMetricsService {
  private readonly inflight = new Map<CollectorId, Promise<unknown>>();
  private readonly lastAt = new Map<CollectorId, string>();
  private readonly lastError = new Map<CollectorId, string | null>();
  /** 读取礼貌机制（频率限制 / 登录失效时暂停自动读取）；不设置就不暂停 */
  gate?: CollectGate;

  constructor(
    readonly store: MetricsStore,
    private readonly zsxq: ZsxqCollectorConfig = defaultZsxqConfig(),
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly zsxqCollector: ZsxqCollector = collectZsxq,
    private readonly wechat: WechatCollectorConfig = defaultWechatConfig(),
    private readonly wechatCollector: WechatCollector = collectWechat,
    private readonly xhs: XhsCollectorConfig = defaultXhsConfig(),
    private readonly xhsCollector: XhsCollector = collectXhs,
  ) {}

  /** Whether a collector has everything it needs to run (unconfigured ones are skipped and shown as 未配置). */
  configured(id: CollectorId): boolean {
    if (id === 'zsxq') return Boolean(this.zsxq.cdpUrl) && /^\d{6,20}$/.test(this.zsxq.groupId);
    if (id === 'wechat') return Boolean(this.wechat.cdpUrl);
    return Boolean(this.xhs.cdpUrl);
  }

  overview(now = Date.now()): MetricsOverview & { collect: Record<CollectorId, CollectStatus> } {
    if (demoMode()) this.seedDemo(now);
    const status = (id: CollectorId): CollectStatus => ({ running: this.inflight.has(id), configured: this.configured(id), lastAt: this.lastAt.get(id) ?? null, lastError: this.lastError.get(id) ?? null });
    return { ...buildMetricsOverview(this.store, now), collect: { zsxq: status('zsxq'), wechat: status('wechat'), xhs: status('xhs') } };
  }

  /**
   * 演示模式：给每条指标灌入一段虚构的近 10 天序列（只写本地库；所有自动采集器在演示模式下都不运行）。
   * 只补齐“还没有任何数据”的指标，已经在演示库里手动改过的不会被覆盖。
   */
  seedDemo(now = Date.now()): void {
    const dateOf = (offset: number) => localDateKey(now - offset * DAY);
    const seed = (id: string, values: number[]) => {
      if (this.store.series(id, 1).length > 0) return;
      values.forEach((v, i) => this.store.upsert({ date: dateOf(values.length - 1 - i), metric: id, value: v, origin: 'auto', note: '演示数据' }));
    };
    seed('wechat_followers', [8200, 8254, 8291, 8317, 8352, 8388, 8410, 8446, 8479, 8503]);
    seed('wechat_new_yesterday', [54, 37, 26, 35, 36, 22, 36, 33, 24, 41]);
    seed('wechat_reads_yesterday', [1520, 1488, 1640, 1710, 1558, 1490, 1670, 1724, 1588, 1651]);
    seed('wechat_shares_yesterday', [88, 92, 105, 97, 110, 84, 96, 103, 91, 99]);
    seed('wechat_articles', [210, 210, 211, 211, 212, 212, 212, 213, 213, 214]);
    seed('zsxq_members', [78, 78, 79, 79, 80, 80, 81, 81, 82, 83]);
    seed('zsxq_valid_members', [70, 70, 71, 71, 72, 72, 73, 73, 74, 75]);
    seed('zsxq_topics', [310, 312, 315, 315, 318, 320, 320, 322, 325, 328]);
    seed('zsxq_income_month', [980, 980, 1120, 1120, 1120, 1280, 1280, 1280, 1420, 1560]);
    seed('xhs_followers', [1280, 1296, 1310, 1322, 1340, 1351, 1368, 1380, 1394, 1410]);
    seed('xhs_impressions_7d', [9800, 10200, 11000, 10600, 11200, 11800, 12100, 12500, 12300, 12900]);
    seed('xhs_views_7d', [4300, 4600, 5000, 4800, 5100, 5400, 5600, 5800, 5700, 6000]);
    seed('xhs_net_followers_7d', [46, 62, 74, 70, 88, 95, 104, 110, 118, 126]);
    seed('demo_visitors', [320, 340, 335, 352, 360, 371, 365, 390, 402, 410]);
    seed('demo_users', [120, 124, 126, 129, 131, 133, 134, 136, 138, 140]);
    seed('demo_revenue', [980, 980, 1010, 1010, 1150, 1150, 1150, 1220, 1220, 1360]);
  }

  record(input: Parameters<typeof validateEntry>[0], now = Date.now()): MetricEntry {
    const entry = validateEntry(input, now);
    const def = BY_ID.get(entry.metric)!;
    if (def.source !== 'manual') throw new MetricsError('NOT_MANUAL', '这个指标是自动采集的，不需要手动录入');
    this.store.upsert(entry);
    return entry;
  }

  private run<T>(id: CollectorId, now: number, work: () => Promise<{ snap: T; entries: MetricEntry[] }>, opts: CollectOpts = {}): Promise<T> {
    const existing = this.inflight.get(id);
    if (existing) return existing as Promise<T>;
    const site = SITE_OF[id];
    const p = (async () => {
      // 先让出一次，保证下面的 inflight.set 在 finally 里的 delete 之前执行（暂停期会同步抛错）
      await Promise.resolve();
      try {
        // 演示模式下绝不执行真实采集（不会碰 Chrome/端口/任何外部会话）
        if (demoMode()) throw new MetricsError('DEMO_MODE', '演示模式不执行真实采集');
        if (opts.auto && site) this.gate?.assertOpen(site, now);
        const { snap, entries } = await work();
        for (const e of entries) this.store.upsert(e);
        this.lastAt.set(id, new Date(now).toISOString());
        this.lastError.set(id, null);
        if (!opts.auto && site) this.gate?.noteSuccess(site);
        return snap;
      } catch (e) {
        this.lastError.set(id, e instanceof MetricsError ? e.message : redactText(`采集失败：${(e as Error).message}`, 120));
        if (site && !(e instanceof MetricsError && e.code === 'COLLECT_PAUSED')) this.gate?.noteFailure(site, e, now);
        throw e;
      } finally {
        this.inflight.delete(id);
      }
    })();
    this.inflight.set(id, p);
    return p;
  }

  async collectZsxq(now = Date.now(), opts: CollectOpts = {}): Promise<ZsxqSnapshot> {
    const snap = await this.run('zsxq', now, async () => {
      const snapshot = await this.zsxqCollector(this.zsxq, this.fetchImpl);
      return { snap: snapshot, entries: zsxqEntries(snapshot, now) };
    }, opts);
    // 成员数等已经记下；收入读不到时把原因显示出来（部分成功）
    this.lastError.set('zsxq', snap.incomeError ?? null);
    return snap;
  }

  collectWechat(now = Date.now(), opts: CollectOpts = {}): Promise<WechatSnapshot> {
    return this.run('wechat', now, async () => {
      const snap = await this.wechatCollector(this.wechat, this.fetchImpl);
      return { snap, entries: wechatEntries(snap, now) };
    }, opts);
  }

  collectXhs(now = Date.now(), opts: CollectOpts = {}): Promise<XhsSnapshot> {
    return this.run('xhs', now, async () => {
      const snap = await this.xhsCollector(this.xhs, this.fetchImpl);
      return { snap, entries: xhsEntries(snap, now) };
    }, opts);
  }

  /** Collect every source now (used before building the weekly report so the numbers are fresh). Never throws: failures show up in `collect.*.lastError`. 一个接一个读，中间随机停几秒；遇到暂停的网站会跳过。 */
  async collectAll(now = Date.now(), opts: CollectOpts = { auto: true }): Promise<void> {
    if (demoMode()) {
      this.seedDemo(now);
      return;
    }
    const auto = opts;
    const steps: Array<[CollectorId, () => Promise<unknown>]> = [
      ['zsxq', () => this.collectZsxq(now, auto)] as [CollectorId, () => Promise<unknown>],
      ['wechat', () => this.collectWechat(now, auto)] as [CollectorId, () => Promise<unknown>],
      ['xhs', () => this.collectXhs(now, auto)] as [CollectorId, () => Promise<unknown>],
    ].filter(([id]) => this.configured(id));
    for (let i = 0; i < steps.length; i += 1) {
      if (i > 0) await politePause();
      await steps[i][1]().catch(() => undefined);
    }
  }

  /** Collect each source at most once per local day (called in the background when the overview is opened, so no scheduler is needed). 一个接一个读，中间随机停几秒。 */
  async collectIfStale(now = Date.now()): Promise<CollectorId[]> {
    if (demoMode()) {
      this.seedDemo(now);
      return [];
    }
    const done: CollectorId[] = [];
    const today = localDateKey(now);
    const auto = { auto: true };
    const jobs: Array<[CollectorId, string, () => Promise<unknown>]> = [
      ['zsxq', 'zsxq_members', () => this.collectZsxq(now, auto)] as [CollectorId, string, () => Promise<unknown>],
      ['wechat', 'wechat_followers', () => this.collectWechat(now, auto)] as [CollectorId, string, () => Promise<unknown>],
      ['xhs', 'xhs_impressions_7d', () => this.collectXhs(now, auto)] as [CollectorId, string, () => Promise<unknown>],
    ].filter(([id]) => this.configured(id));
    let first = true;
    for (const [id, metric, go] of jobs) {
      if (this.store.series(metric, 1)[0]?.date === today) continue;
      if (!first) await politePause();
      first = false;
      try {
        await go();
        done.push(id);
      } catch {
        /* the error is kept in lastError and shown on the page */
      }
    }
    return done;
  }
}
