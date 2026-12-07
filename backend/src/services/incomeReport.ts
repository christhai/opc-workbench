import { MetricsError, cdpUrlFromEnv, withCdpTab } from './businessMetrics';
import { MANUAL_MIN_INTERVAL_MS, politePause, type CollectGate, type Site } from './collectGate';
import { localDateKey, type WorkLogStore } from './workLog';
import { demoIncomeRows, demoMode } from './demoData';

/**
 * 经营收入报表：私域社群（会员费实收，数据源：知识星球）、公众号（流量主广告分成）。
 * 都是通过 9222 Chrome 里已登录的后台只读汇总数字：
 * - 社群：收入数据的“每日趋势”接口（只有金额汇总，不读成员昵称的明细报表）；
 * - 公众号：流量主“财务管理”里的结算记录（只读金额；同一页的收款账户/银行卡信息接口从不调用）。
 */

export type IncomeSource = 'zsxq' | 'wechat';
export const INCOME_SOURCES: IncomeSource[] = ['zsxq', 'wechat'];
export const SOURCE_LABEL: Record<IncomeSource, string> = { zsxq: '私域社群', wechat: '公众号' };

const DAY = 86_400_000;

export interface IncomeRow {
  source: IncomeSource;
  /** YYYY-MM-DD（社群是付款当天；公众号是结算周期的最后一天） */
  period: string;
  /** zsxq: membership|renewal|reward|question；wechat: ads|ads_pending */
  kind: string;
  amountFen: number;
}

export interface SourceMeta {
  source: IncomeSource;
  /** 最近一次成功读取 */
  fetchedAt: string | null;
  /** 最近一次尝试（成功或失败），用来避免失败后每次打开页面都重试 */
  triedAt?: string | null;
  error: string | null;
  extra: Record<string, number>;
}

// ---------------------------------------------------------------- 解析（纯函数）

const fen = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0);

/** 退款在后台是负数（例如 -150.40 元），一并算进去，这样每年的合计才和社群后台的“累计收入”对得上 */
export function parseZsxqTrend(list: unknown): IncomeRow[] {
  if (!Array.isArray(list)) return [];
  const rows: IncomeRow[] = [];
  for (const x of list as Array<Record<string, unknown>>) {
    const date = typeof x.date === 'string' ? x.date.slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    for (const [field, kind] of [['membership_fee', 'membership'], ['renewal_fee', 'renewal'], ['reward_fee', 'reward'], ['question_fee', 'question']] as const) {
      const amountFen = fen(x[field]);
      if (amountFen !== 0) rows.push({ source: 'zsxq', period: date, kind, amountFen });
    }
  }
  return rows;
}

/** "2026年10月1日至15日" → 2026-10-15；跨月写法 "…至11月2日" 也认；认不出来就用结算月的 28 号 */
export function settlementEnd(zone: unknown, month: unknown): string | null {
  if (typeof zone === 'string') {
    const m = /(\d{4})年(\d{1,2})月(\d{1,2})日至(?:(\d{1,2})月)?(\d{1,2})日/.exec(zone);
    if (m) {
      const mo = Number(m[4] ?? m[2]);
      return `${m[1]}-${String(mo).padStart(2, '0')}-${String(Number(m[5])).padStart(2, '0')}`;
    }
  }
  if (typeof month === 'string' && /^\d{6}$/.test(month)) return `${month.slice(0, 4)}-${month.slice(4)}-28`;
  return null;
}

export function parseWechatSettlements(json: unknown, today: string): { rows: IncomeRow[]; extra: Record<string, number> } {
  const j = json as { settlement_list?: Array<Record<string, unknown>>; revenue_all?: unknown; settled_revenue_all?: unknown; penalty_all?: unknown } | null;
  if (!j || !Array.isArray(j.settlement_list)) throw new MetricsError('WECHAT_ADS_FAILED', '读取公众号流量主结算记录失败');
  const rows: IncomeRow[] = [];
  for (const s of j.settlement_list) {
    const period = settlementEnd(s.zone, s.month);
    const amountFen = fen(s.settled_revenue);
    if (period && amountFen !== 0) rows.push({ source: 'wechat', period, kind: 'ads', amountFen });
  }
  const revenueAll = fen(j.revenue_all);
  const settledAll = fen(j.settled_revenue_all);
  const pending = Math.max(0, revenueAll - settledAll);
  if (pending > 0) rows.push({ source: 'wechat', period: today, kind: 'ads_pending', amountFen: pending });
  return { rows, extra: { revenueAllFen: revenueAll, settledAllFen: settledAll, penaltyFen: fen(j.penalty_all), pendingFen: pending } };
}

const cstDate = (ms: number): string => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- 读取（9222 Chrome）

export interface IncomeCollectConfig {
  cdpUrl: string;
  zsxqGroupId: string;
  /** 社群收入从哪天开始读 */
  zsxqSince: string;
}

export function defaultIncomeConfig(env: NodeJS.ProcessEnv = process.env): IncomeCollectConfig {
  return {
    cdpUrl: cdpUrlFromEnv(env),
    zsxqGroupId: env.ZSXQ_GROUP_ID?.trim() || '',
    zsxqSince: env.ZSXQ_INCOME_SINCE?.trim() || '2023-01-01',
  };
}

async function waitFor(cdp: { evaluate<T>(e: string): Promise<T> }, expr: string, ok: (v: string) => boolean, tries = 30, ms = 1000): Promise<string> {
  let last = '';
  for (let i = 0; i < tries; i += 1) {
    last = await cdp.evaluate<string>(expr).catch(() => '');
    if (ok(last)) return last;
    await new Promise((r) => setTimeout(r, ms));
  }
  return last;
}

export async function collectZsxqIncome(cfg: IncomeCollectConfig, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<IncomeRow[]> {
  if (!cfg.cdpUrl) throw new MetricsError('BROWSER_NOT_CONFIGURED', '未配置采集浏览器（在 backend/.env.local 设置 WORKBENCH_CDP_URL）');
  if (!cfg.zsxqGroupId) throw new MetricsError('BAD_CONFIG', '未配置 ZSXQ_GROUP_ID（在 backend/.env.local 中设置你的社群群 ID）');
  if (!/^\d{6,20}$/.test(cfg.zsxqGroupId)) throw new MetricsError('BAD_CONFIG', 'ZSXQ_GROUP_ID 无效');
  // 按“北京时间的天”切成不超过 360 天的连续窗口（接口一次最多给 365 天）
  const windows: Array<{ begin: string; end: string }> = [];
  let end = cstDate(now);
  const floor = cfg.zsxqSince;
  while (end >= floor) {
    const beginMs = Math.max(Date.parse(`${floor}T00:00:00Z`), Date.parse(`${end}T00:00:00Z`) - 359 * DAY);
    const begin = new Date(beginMs).toISOString().slice(0, 10);
    windows.push({ begin, end });
    end = new Date(beginMs - DAY).toISOString().slice(0, 10);
  }
  const raw = await withCdpTab(
    cfg.cdpUrl,
    `https://wx.zsxq.com/group/${cfg.zsxqGroupId}`,
    async (cdp) => {
      await waitFor(cdp, 'location.origin + "|" + document.readyState', (v) => v.startsWith('https://wx.zsxq.com|') && !v.endsWith('|loading'));
      await new Promise((r) => setTimeout(r, 2500));
      return cdp.evaluate<{ ok: boolean; list: unknown[]; code?: number }>(`(async () => {
        const out = [];
        let lastCode = 0;
        for (const w of ${JSON.stringify(windows)}) {
          let ok = false;
          for (let i = 0; i < 3 && !ok; i += 1) {
            const q = 'begin_time=' + encodeURIComponent(w.begin + 'T00:00:00.000+0800') + '&end_time=' + encodeURIComponent(w.end + 'T23:59:59.999+0800');
            try {
              const r = await fetch('https://api.zsxq.com/v2/dashboard/groups/${cfg.zsxqGroupId}/incomes/trend_data?' + q, { credentials: 'include' });
              const j = await r.json();
              if (j && j.succeeded && j.resp_data && Array.isArray(j.resp_data.trend_data)) { out.push(...j.resp_data.trend_data); ok = true; }
              else if (j && j.code) lastCode = j.code;
            } catch (e) { /* retry */ }
            if (!ok) await new Promise((r) => setTimeout(r, 2500));
          }
          if (!ok) return { ok: false, list: [], code: lastCode };
        }
        return { ok: true, list: out };
      })()`);
    },
    fetchImpl,
  );
  if (raw && !raw.ok && raw.code === 1059) throw new MetricsError('ZSXQ_RATE_LIMITED', '知识星球返回了“访问太频繁”（1059），自动读取先暂停一段时间');
  if (!raw?.ok) throw new MetricsError('ZSXQ_INCOME_DENIED', '读不到星球收入数据：请确认 9222 Chrome 已登录星球，且账号是星主/合伙人/管理员');
  return parseZsxqTrend(raw.list);
}

export async function collectWechatIncome(cfg: IncomeCollectConfig, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<{ rows: IncomeRow[]; extra: Record<string, number> }> {
  if (!cfg.cdpUrl) throw new MetricsError('BROWSER_NOT_CONFIGURED', '未配置采集浏览器（在 backend/.env.local 设置 WORKBENCH_CDP_URL）');
  const today = cstDate(now);
  const json = await withCdpTab(
    cfg.cdpUrl,
    'https://mp.weixin.qq.com/',
    async (cdp) => {
      let token = '';
      for (let i = 0; i < 25 && !token; i += 1) {
        const href = await cdp.evaluate<string>('location.href').catch(() => '');
        const m = /[?&]token=(\d+)/.exec(href);
        if (href.startsWith('https://mp.weixin.qq.com/cgi-bin/') && m) token = m[1];
        else if (/login/.test(href)) break;
        else await new Promise((r) => setTimeout(r, 1000));
      }
      if (!token) throw new MetricsError('WECHAT_NOT_LOGGED_IN', '公众号后台未登录，请在 9222 Chrome 里重新登录 mp.weixin.qq.com');
      // 流量主接口要先打开“财务管理”页（页面脚本会完成流量主的登录握手）；只读结算记录，不碰收款账户信息
      await cdp.evaluate(`void (location.href = '/cgi-bin/frame?t=ad_system/common_frame&t1=publisher/publisher_pay&token=${token}&lang=zh_CN')`).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 2000));
      await waitFor(cdp, 'location.pathname + "|" + document.readyState', (v) => v.startsWith('/cgi-bin/frame|') && v.endsWith('|complete'), 25);
      await new Promise((r) => setTimeout(r, 5000));
      return cdp.evaluate<{ list: Array<Record<string, unknown>>; revenue_all?: unknown; settled_revenue_all?: unknown; penalty_all?: unknown; limited?: boolean } | null>(`(async () => {
        const base = '/promotion/publisher/publisher_stat?action=settled&cont_type=1&start_date=2023-01-01&end_date=${today}&token=${token}&appid=&spid=';
        let first = null;
        for (let i = 0; i < 3 && !first; i += 1) {
          try { const r = await fetch(base + '&page=1&page_size=50', { credentials: 'include' }); const j = await r.json(); if (j && Array.isArray(j.settlement_list)) first = j; else if (j && j.base_resp && j.base_resp.ret === 200013) return { list: [], limited: true }; } catch (e) { /* retry */ }
          if (!first) await new Promise((r) => setTimeout(r, 3000));
        }
        if (!first) return null;
        const list = [...first.settlement_list];
        const total = Number(first.total_num || list.length);
        for (let page = 2; list.length < total && page <= 20; page += 1) {
          const r = await fetch(base + '&page=' + page + '&page_size=50', { credentials: 'include' });
          const j = await r.json();
          if (!j || !Array.isArray(j.settlement_list) || j.settlement_list.length === 0) break;
          list.push(...j.settlement_list);
        }
        return { list: list.map((s) => ({ zone: s.zone, month: s.month, settled_revenue: s.settled_revenue })), revenue_all: first.revenue_all, settled_revenue_all: first.settled_revenue_all, penalty_all: first.penalty_all };
      })()`);
    },
    fetchImpl,
  );
  if (json?.limited) throw new MetricsError('WECHAT_RATE_LIMITED', '公众号后台提示“操作太频繁”，自动读取先暂停一段时间');
  if (!json) throw new MetricsError('WECHAT_ADS_FAILED', '读取公众号流量主结算记录失败：可能后台正在维护，或账号没有开通流量主');
  return parseWechatSettlements({ settlement_list: json.list, revenue_all: json.revenue_all, settled_revenue_all: json.settled_revenue_all, penalty_all: json.penalty_all }, today);
}

// ---------------------------------------------------------------- 本地存储

export class IncomeStore {
  constructor(private readonly store: WorkLogStore) {
    const db = store.database;
    db.exec(`CREATE TABLE IF NOT EXISTS income_entries (
      source TEXT NOT NULL, period TEXT NOT NULL, kind TEXT NOT NULL, amount_fen INTEGER NOT NULL,
      PRIMARY KEY (source, period, kind)
    )`);
    db.exec('CREATE TABLE IF NOT EXISTS income_source_meta (source TEXT PRIMARY KEY, fetched_at TEXT, tried_at TEXT, error TEXT, extra_json TEXT NOT NULL DEFAULT \'{}\')');
  }

  /** 用这次读到的数据整体替换该来源的记录（金额会被后台修正，所以不做追加） */
  replace(source: IncomeSource, rows: IncomeRow[], extra: Record<string, number>, now = Date.now()): void {
    const db = this.store.database;
    const ins = db.prepare('INSERT INTO income_entries (source, period, kind, amount_fen) VALUES (?, ?, ?, ?) ON CONFLICT(source, period, kind) DO UPDATE SET amount_fen = amount_fen + excluded.amount_fen');
    db.transaction(() => {
      db.prepare('DELETE FROM income_entries WHERE source = ?').run(source);
      for (const r of rows) ins.run(r.source, r.period, r.kind, r.amountFen);
      const at = new Date(now).toISOString();
      db.prepare("INSERT INTO income_source_meta (source, fetched_at, tried_at, error, extra_json) VALUES (?, ?, ?, NULL, ?) ON CONFLICT(source) DO UPDATE SET fetched_at = excluded.fetched_at, tried_at = excluded.tried_at, error = NULL, extra_json = excluded.extra_json").run(source, at, at, JSON.stringify(extra));
    })();
  }

  recordError(source: IncomeSource, message: string, now = Date.now()): void {
    this.store.database
      .prepare("INSERT INTO income_source_meta (source, fetched_at, tried_at, error, extra_json) VALUES (?, NULL, ?, ?, '{}') ON CONFLICT(source) DO UPDATE SET tried_at = excluded.tried_at, error = excluded.error")
      .run(source, new Date(now).toISOString(), message);
  }

  rows(): IncomeRow[] {
    return (this.store.database.prepare('SELECT source, period, kind, amount_fen AS amountFen FROM income_entries ORDER BY period').all() as IncomeRow[]);
  }

  metas(): SourceMeta[] {
    const rows = this.store.database.prepare('SELECT source, fetched_at AS fetchedAt, tried_at AS triedAt, error, extra_json AS extra FROM income_source_meta').all() as Array<{ source: IncomeSource; fetchedAt: string | null; triedAt: string | null; error: string | null; extra: string }>;
    return rows.map((r) => {
      let extra: Record<string, number> = {};
      try {
        extra = JSON.parse(r.extra);
      } catch {
        /* ignore */
      }
      return { source: r.source, fetchedAt: r.fetchedAt, triedAt: r.triedAt, error: r.error, extra };
    });
  }
}

// ---------------------------------------------------------------- 汇总（元）

const yuan = (fenAmount: number): number => Math.round(fenAmount) / 100;
const monthOf = (period: string): string => period.slice(0, 7);

export interface ChannelSummary {
  source: IncomeSource;
  label: string;
  thisMonth: number;
  lastMonth: number;
  /** 本月相对上月：上月为 0 时为 null */
  momPct: number | null;
  thisYear: number;
  lastYear: number;
  /** 去年同一天之前的累计（今年到现在 vs 去年同期） */
  lastYearSamePeriod: number;
  total: number;
  /** 收入最高的一个月 */
  bestMonth: { month: string; amount: number } | null;
  /** 今年内的构成（社群：新加入/续期/赞赏/付费提问；公众号：已结算/待结算） */
  breakdownThisYear: Array<{ kind: string; label: string; amount: number }>;
  fetchedAt: string | null;
  error: string | null;
  extra: Record<string, number>;
}

export interface IncomeOverview {
  generatedAt: string;
  today: string;
  months: string[];
  channels: ChannelSummary[];
  /** 每月各来源（元），与 months 对齐 */
  monthly: Record<IncomeSource, number[]>;
  monthlyTotal: number[];
  years: Array<{ year: string; zsxq: number; wechat: number; total: number }>;
  totals: { thisMonth: number; lastMonth: number; momPct: number | null; thisYear: number; lastYear: number; lastYearSamePeriod: number; total: number };
  insights: string[];
  hasData: boolean;
}

const KIND_LABEL: Record<string, string> = { membership: '新加入', renewal: '续期', reward: '赞赏', question: '付费提问', ads: '广告分成（已结算）', ads_pending: '广告分成（待结算）', order: '会员订单' };

function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const pct = (now: number, before: number): number | null => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

export function buildIncomeOverview(rows: IncomeRow[], metas: SourceMeta[], now = Date.now(), monthsBack = 18): IncomeOverview {
  const today = localDateKey(now);
  const thisMonth = monthOf(today);
  const lastMonth = addMonths(thisMonth, -1);
  const thisYear = today.slice(0, 4);
  const lastYear = String(Number(thisYear) - 1);
  const sameDayLastYear = `${lastYear}${today.slice(4)}`;
  const months = Array.from({ length: monthsBack }, (_, i) => addMonths(thisMonth, i - (monthsBack - 1)));
  const sum = (list: IncomeRow[]) => list.reduce((s, r) => s + r.amountFen, 0);
  const monthly = {} as Record<IncomeSource, number[]>;
  const channels: ChannelSummary[] = INCOME_SOURCES.map((source) => {
    const mine = rows.filter((r) => r.source === source);
    monthly[source] = months.map((m) => yuan(sum(mine.filter((r) => monthOf(r.period) === m))));
    const byMonth = new Map<string, number>();
    for (const r of mine) byMonth.set(monthOf(r.period), (byMonth.get(monthOf(r.period)) ?? 0) + r.amountFen);
    const best = [...byMonth.entries()].sort((a, b) => b[1] - a[1])[0];
    const thisYearRows = mine.filter((r) => r.period.startsWith(thisYear));
    const kinds = new Map<string, number>();
    for (const r of thisYearRows) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + r.amountFen);
    const meta = metas.find((m) => m.source === source);
    const cur = yuan(byMonth.get(thisMonth) ?? 0);
    const prev = yuan(byMonth.get(lastMonth) ?? 0);
    return {
      source,
      label: SOURCE_LABEL[source],
      thisMonth: cur,
      lastMonth: prev,
      momPct: pct(cur, prev),
      thisYear: yuan(sum(thisYearRows)),
      lastYear: yuan(sum(mine.filter((r) => r.period.startsWith(lastYear)))),
      lastYearSamePeriod: yuan(sum(mine.filter((r) => r.period.startsWith(lastYear) && r.period <= sameDayLastYear))),
      total: yuan(sum(mine)),
      bestMonth: best ? { month: best[0], amount: yuan(best[1]) } : null,
      breakdownThisYear: [...kinds.entries()].map(([kind, amount]) => ({ kind, label: KIND_LABEL[kind] ?? kind, amount: yuan(amount) })).sort((a, b) => b.amount - a.amount),
      fetchedAt: meta?.fetchedAt ?? null,
      error: meta?.error ?? null,
      extra: meta?.extra ?? {},
    };
  });
  const monthlyTotal = months.map((_, i) => Math.round(INCOME_SOURCES.reduce((s, src) => s + monthly[src][i], 0) * 100) / 100);
  const yearList = [...new Set(rows.map((r) => r.period.slice(0, 4)))].sort();
  const years = yearList.map((year) => {
    const of = (src: IncomeSource) => yuan(sum(rows.filter((r) => r.source === src && r.period.startsWith(year))));
    const z = of('zsxq');
    const w = of('wechat');
    return { year, zsxq: z, wechat: w, total: Math.round((z + w) * 100) / 100 };
  });
  const tot = (pick: (c: ChannelSummary) => number) => Math.round(channels.reduce((s, c) => s + pick(c), 0) * 100) / 100;
  const totals = {
    thisMonth: tot((c) => c.thisMonth),
    lastMonth: tot((c) => c.lastMonth),
    momPct: pct(tot((c) => c.thisMonth), tot((c) => c.lastMonth)),
    thisYear: tot((c) => c.thisYear),
    lastYear: tot((c) => c.lastYear),
    lastYearSamePeriod: tot((c) => c.lastYearSamePeriod),
    total: tot((c) => c.total),
  };
  return { generatedAt: new Date(now).toISOString(), today, months, channels, monthly, monthlyTotal, years, totals, insights: incomeInsights(totals, channels), hasData: rows.length > 0 };
}

const money = (n: number) => `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

export function incomeInsights(totals: IncomeOverview['totals'], channels: ChannelSummary[]): string[] {
  const out: string[] = [];
  if (totals.total <= 0) return out;
  const mom = totals.momPct == null ? '' : `，比上月 ${totals.momPct >= 0 ? '多' : '少'} ${Math.abs(totals.momPct)}%`;
  out.push(`本月到现在收入 ${money(totals.thisMonth)}（上月 ${money(totals.lastMonth)}${mom}）；今年累计 ${money(totals.thisYear)}。`);
  if (totals.lastYearSamePeriod > 0) {
    const diff = Math.round(((totals.thisYear - totals.lastYearSamePeriod) / totals.lastYearSamePeriod) * 100);
    out.push(`和去年同期（${money(totals.lastYearSamePeriod)}）相比，今年到现在${diff >= 0 ? '多' : '少'}了 ${Math.abs(diff)}%。`);
  }
  const ranked = [...channels].filter((c) => c.thisYear > 0).sort((a, b) => b.thisYear - a.thisYear);
  if (ranked.length && totals.thisYear > 0) {
    const share = Math.round((ranked[0].thisYear / totals.thisYear) * 100);
    out.push(`今年收入主要来自「${ranked[0].label}」，占 ${share}%${share >= 70 ? '，收入比较集中在一个来源' : ''}。`);
  }
  const zsxq = channels.find((c) => c.source === 'zsxq');
  if (zsxq && zsxq.total > 0) {
    const renewal = zsxq.breakdownThisYear.find((b) => b.kind === 'renewal')?.amount ?? 0;
    if (zsxq.thisYear > 0 && renewal / zsxq.thisYear < 0.1) out.push(`社群今年的收入里续期只占 ${Math.round((renewal / zsxq.thisYear) * 100)}%，收入基本靠新成员加入。`);
  }
  if (totals.thisMonth === 0) out.push('本月到现在还没有新收入。');
  return out;
}

// ---------------------------------------------------------------- 服务

export interface IncomeServiceDeps {
  store: IncomeStore;
  collectors?: Partial<{
    zsxq: () => Promise<IncomeRow[]>;
    wechat: () => Promise<{ rows: IncomeRow[]; extra: Record<string, number> }>;
  }>;
  /** 自动读取超过这个时长才重新读（默认 24 小时：收入一天才更新一次） */
  staleMs?: number;
  /** 暂停自动读取（频率限制 / 登录失效）；不传就不暂停 */
  gate?: CollectGate;
  /** 手动点“重新读取”的最短间隔 */
  manualMinIntervalMs?: number;
  pause?: () => Promise<void>;
}

const SITE_OF_SOURCE: Record<IncomeSource, Site> = { zsxq: 'zsxq', wechat: 'wechat' };

export class IncomeReportService {
  private inflight: Promise<void> | null = null;

  constructor(private readonly deps: IncomeServiceDeps) {}

  /** auto=true：打开页面发现数据过期、或周日晚的定时任务；手动点按钮是 auto=false */
  private async refresh(now: number, auto: boolean): Promise<void> {
    if (!this.inflight) {
      const c = this.deps.collectors ?? {};
      const gate = this.deps.gate;
      const pause = this.deps.pause ?? politePause;
      const steps: Array<[IncomeSource, undefined | (() => Promise<{ rows: IncomeRow[]; extra: Record<string, number> }>)]> = [
        ['zsxq', c.zsxq ? async () => ({ rows: await (c.zsxq as () => Promise<IncomeRow[]>)(), extra: {} }) : undefined],
        ['wechat', c.wechat],
      ];
      this.inflight = (async () => {
        let first = true;
        for (const [source, fn] of steps) {
          if (!fn) continue;
          const site = SITE_OF_SOURCE[source];
          try {
            if (auto) gate?.assertOpen(site, now);
          } catch (e) {
            this.deps.store.recordError(source, (e as Error).message, now);
            continue;
          }
          if (!first) await pause();
          first = false;
          try {
            const r = await fn();
            this.deps.store.replace(source, r.rows, r.extra, now);
            if (!auto) gate?.noteSuccess(site);
          } catch (e) {
            gate?.noteFailure(site, e, now);
            this.deps.store.recordError(source, e instanceof MetricsError ? e.message : `读取${SOURCE_LABEL[source]}收入失败`, now);
          }
        }
      })().finally(() => {
        this.inflight = null;
      });
    }
    await this.inflight;
  }

  async getOverview(opts: { refresh?: boolean; auto?: boolean; now?: number } = {}): Promise<IncomeOverview> {
    const now = opts.now ?? Date.now();
    if (demoMode()) {
      // 演示模式：灌入一份虚构流水后直接用本地数据出报表，绝不触发真实采集。
      if (this.deps.store.rows().length === 0) {
        const rows = demoIncomeRows(now);
        for (const source of INCOME_SOURCES) {
          this.deps.store.replace(source, rows.filter((r) => r.source === source), {}, now);
        }
      }
      return buildIncomeOverview(this.deps.store.rows(), this.deps.store.metas(), now);
    }
    const staleMs = this.deps.staleMs ?? 24 * 3_600_000;
    const minManual = this.deps.manualMinIntervalMs ?? MANUAL_MIN_INTERVAL_MS;
    const tried = INCOME_SOURCES.map((s) => this.deps.store.metas().find((m) => m.source === s)?.triedAt);
    const oldest = tried.some((f) => !f) ? Infinity : Math.max(...tried.map((f) => now - Date.parse(f as string)));
    const newest = tried.some((f) => !f) ? Infinity : Math.min(...tried.map((f) => now - Date.parse(f as string)));
    if (opts.refresh && opts.auto) await this.refresh(now, true);
    else if (opts.refresh) {
      if (newest >= minManual) await this.refresh(now, false);
    } else if (oldest > staleMs) await this.refresh(now, true);
    return buildIncomeOverview(this.deps.store.rows(), this.deps.store.metas(), now);
  }
}
