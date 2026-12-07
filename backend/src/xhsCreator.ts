import type { CreatorMetric, CreatorNoteDetail, CreatorProfile, DetailRow, NotePerformance, XhsPeriod } from './types';
import { cdpUrlFromEnv, withCdpTab } from './services/businessMetrics';

/**
 * 小红书创作服务平台（creator.xiaohongshu.com）只读采集。
 * 统一走本机已登录 Chrome 的 CDP：只读取你自己账号在创作服务平台里本来就能看到的数据，
 * 不写入、不发布、不点赞评论。采集页面是临时标签页，用完即关。
 * 接口路径参考了开源项目 OpenCLI（Apache-2.0）的小红书适配器，代码为本项目自行实现。
 */

export type XhsErrorCode = 'NOT_CONFIGURED' | 'BRIDGE' | 'LOGIN' | 'TIMEOUT' | 'OTHER';

export class XhsCollectError extends Error {
  constructor(public readonly code: XhsErrorCode, message: string) {
    super(message);
  }
}

const CREATOR = 'https://creator.xiaohongshu.com';
const NOTE_ID_RE = /^[0-9a-fA-F]{16,32}$/;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Cdp = { evaluate<T>(expr: string): Promise<T> };

function toCollectError(e: unknown): XhsCollectError {
  if (e instanceof XhsCollectError) return e;
  const err = e as { code?: string; message?: string };
  const msg = err.message ?? String(e);
  if (err.code === 'CDP_UNAVAILABLE') return new XhsCollectError('BRIDGE', '无法连接采集用的 Chrome（CDP）。请确认已用 --remote-debugging-port 启动，并且 WORKBENCH_CDP_URL 正确。');
  if (/timeout/i.test(msg)) return new XhsCollectError('TIMEOUT', '读取小红书创作服务平台超时，请稍后重试。');
  return new XhsCollectError('OTHER', `读取小红书创作服务平台失败：${msg.slice(0, 200)}`);
}

// 同一时刻只开一个采集标签页，避免并发把用户的 Chrome 塞满
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

async function inTab<T>(url: string, fn: (cdp: Cdp) => Promise<T>): Promise<T> {
  const cdpUrl = cdpUrlFromEnv();
  if (!cdpUrl) throw new XhsCollectError('NOT_CONFIGURED', '未配置采集浏览器（在 backend/.env.local 设置 WORKBENCH_CDP_URL，见 docs/CHROME-CDP.md）。');
  return serial(() => withCdpTab(cdpUrl, url, fn).catch((e) => { throw toCollectError(e); }));
}

/** 等页面加载完；被重定向到登录页就报“未登录”。 */
async function waitReady(cdp: Cdp, origin: string, tries = 30): Promise<void> {
  for (let i = 0; i < tries; i += 1) {
    const s = await cdp.evaluate<string>('location.origin + "|" + location.pathname + "|" + document.readyState').catch(() => '');
    const [o, path, state] = s.split('|');
    if (o === origin && /login/i.test(path ?? '')) throw new XhsCollectError('LOGIN', '小红书登录态失效：请在采集用的 Chrome 里重新登录 creator.xiaohongshu.com。');
    if (o === origin && state && state !== 'loading') return;
    await sleep(1000);
  }
  throw new XhsCollectError('TIMEOUT', '小红书页面加载超时，请稍后重试。');
}

async function getJson(cdp: Cdp, path: string): Promise<Record<string, any>> {
  const r = await cdp.evaluate<Record<string, any> | null>(
    `fetch(${JSON.stringify(path)}, { credentials: 'include' }).then(async (r) => (r.ok ? await r.json() : { error: 'HTTP ' + r.status })).catch((e) => ({ error: String(e && e.message || e) }))`,
  );
  if (!r || r.error) {
    if (/HTTP 40[13]/.test(String(r?.error))) throw new XhsCollectError('LOGIN', '小红书登录态失效：请在采集用的 Chrome 里重新登录 creator.xiaohongshu.com。');
    throw new XhsCollectError('OTHER', `小红书接口返回异常：${String(r?.error ?? 'empty')}`);
  }
  return r;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : parseInt(String(v ?? '0'), 10) || 0);

// ===== 账号资料与总览（直接带 cookie 请求，不需要页面签名）=====

export function parseProfile(raw: Record<string, any> | undefined): CreatorProfile | null {
  const d = raw?.data;
  if (!d || typeof d !== 'object') return null;
  const grow = d.grow_info ?? {};
  const bio = String(d.personal_desc ?? '').replace(/\n/g, ' | ');
  return {
    name: String(d.name ?? ''),
    followers: num(d.fans_count),
    following: num(d.follow_count),
    likesCollects: num(d.faved_count),
    creatorLevel: num(grow.level),
    levelProgress: `${num(grow.fans_count)}/${num(grow.max_fans_count)} fans`,
    bio,
    raw: { Name: d.name, Followers: d.fans_count, Following: d.follow_count, 'Likes & Collects': d.faved_count },
  };
}

const METRIC_FIELDS: Array<[key: string, label: string, total: string, list: string | null]> = [
  ['views', '观看数 (views)', 'view_count', 'view_list'],
  ['avg_view_time', '平均观看时长 (avg view time ms)', 'view_time_avg', 'view_time_list'],
  ['home_views', '主页访问 (home views)', 'home_view_count', 'home_view_list'],
  ['likes', '点赞数 (likes)', 'like_count', 'like_list'],
  ['collects', '收藏数 (collects)', 'collect_count', 'collect_list'],
  ['comments', '评论数 (comments)', 'comment_count', 'comment_list'],
  ['danmaku', '弹幕数 (danmaku)', 'danmaku_count', null],
  ['shares', '分享数 (shares)', 'share_count', 'share_list'],
  ['new_followers', '涨粉数 (new followers)', 'rise_fans_count', 'rise_fans_list'],
];

export function parseStats(raw: Record<string, any> | undefined, period: XhsPeriod): CreatorMetric[] {
  const s = raw?.data?.[period];
  if (!s || typeof s !== 'object') return [];
  return METRIC_FIELDS.map(([key, label, total, list]) => {
    const t = num(s[total]);
    const points = list && Array.isArray(s[list]) ? (s[list] as Array<{ count?: unknown }>).map((p) => num(p.count)) : [];
    return { key, label, total: t, trend: points, rawName: label, rawTotal: t };
  });
}

// ===== 页面签名接口：只能“旁听”页面自己发出的请求 =====
// 直接 fetch 这些接口会因缺少页面签名返回 406，所以在页面里挂一个钩子，
// 记录页面自己（单页应用路由切换时）发出的请求的返回内容。

export function captureHookScript(paths: string[]): string {
  return `(() => {
    const targets = ${JSON.stringify(paths)};
    const want = (u) => { try { return targets.includes(new URL(String(u), location.origin).pathname); } catch (_) { return false; } };
    window.__opcCapture = {};
    if (window.__opcCaptureInstalled) return true;
    window.__opcCaptureInstalled = true;
    const origFetch = window.fetch;
    window.fetch = async function (...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
        if (want(url)) resp.clone().text().then((body) => { window.__opcCapture[url] = { ok: resp.ok, status: resp.status, body }; }).catch(() => {});
      } catch (_) {}
      return resp;
    };
    const Orig = window.XMLHttpRequest;
    function Hooked() {
      const xhr = new Orig();
      const open = xhr.open;
      let u = '';
      xhr.open = function (m, url, ...rest) { u = url; return open.call(this, m, url, ...rest); };
      xhr.addEventListener('load', () => { try { if (want(u)) window.__opcCapture[u] = { ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, body: xhr.responseText }; } catch (_) {} });
      return xhr;
    }
    Hooked.prototype = Orig.prototype;
    for (const k of ['UNSENT', 'OPENED', 'HEADERS_RECEIVED', 'LOADING', 'DONE']) if (k in Orig) Hooked[k] = Orig[k];
    window.XMLHttpRequest = Hooked;
    return true;
  })()`;
}

type CaptureMap = Record<string, { ok: boolean; status: number; body: string }>;

async function pollCapture(cdp: Cdp, done: (m: CaptureMap) => boolean, attempts = 40): Promise<CaptureMap> {
  let map: CaptureMap = {};
  for (let i = 0; i < attempts; i += 1) {
    await sleep(500);
    const raw = await cdp.evaluate<string>('JSON.stringify(window.__opcCapture || {})').catch(() => '{}');
    try { map = JSON.parse(raw) as CaptureMap; } catch { map = {}; }
    if (done(map)) break;
  }
  return map;
}

/** 先在创作服务平台首页把单页应用启动起来，再装钩子，再用前端路由切换触发页面自己的签名请求。 */
async function captureViaRoute(cdp: Cdp, paths: string[], route: string, done: (m: CaptureMap) => boolean): Promise<CaptureMap> {
  await waitReady(cdp, CREATOR);
  await sleep(2500);
  await getJson(cdp, '/api/galaxy/creator/home/personal_info'); // 未登录时页面不跳转、只显示登录框，用接口确认登录态
  await cdp.evaluate(captureHookScript(paths));
  await cdp.evaluate(`(() => { history.pushState({}, '', ${JSON.stringify(route)}); window.dispatchEvent(new PopStateEvent('popstate')); return true; })()`);
  return pollCapture(cdp, done);
}

// ===== 笔记列表 =====

const ANALYZE_PATH = '/api/galaxy/creator/datacenter/note/analyze/list';
const ANALYZE_PAGE_SIZE = 10;

export function harvestAnalyzeList(map: CaptureMap): { items: Array<Record<string, any>>; total: number } {
  const items: Array<Record<string, any>> = [];
  const seen = new Set<string>();
  let total = 0;
  for (const [url, cap] of Object.entries(map)) {
    if (!url.includes('/note/analyze/list') || !cap.ok) continue;
    try {
      const data = (JSON.parse(cap.body) as { data?: { total?: number; note_infos?: Array<Record<string, any>> } }).data ?? {};
      if (typeof data.total === 'number') total = Math.max(total, data.total);
      for (const n of data.note_infos ?? []) {
        if (n?.id && !seen.has(n.id)) { seen.add(n.id); items.push(n); }
      }
    } catch { /* 忽略损坏的返回 */ }
  }
  return { items, total };
}

/** 平台时间戳是北京时间（UTC+8），固定偏移，不依赖服务器时区。 */
export function formatPostTime(ts: unknown): string {
  if (typeof ts !== 'number' || !ts) return '';
  const d = new Date(ts + 8 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}年${p(d.getUTCMonth() + 1)}月${p(d.getUTCDate())}日 ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

export function toNotePerformance(items: Array<Record<string, any>>): NotePerformance[] {
  return items
    .filter((n) => typeof n.id === 'string' && n.id)
    .map((n, i) => {
      const views = num(n.read_count);
      const collects = num(n.fav_count);
      return {
        id: n.id as string,
        rank: i + 1,
        title: String(n.title ?? ''),
        date: formatPostTime(n.post_time),
        views,
        likes: num(n.like_count),
        collects,
        comments: num(n.comment_count),
        url: `${CREATOR}/statistics/note-detail?noteId=${encodeURIComponent(n.id as string)}`,
        collectRate: views > 0 ? (collects / views) * 100 : 0,
        lowPerformance: views > 0 && views < 500,
      };
    });
}

async function clickPage(cdp: Cdp, pageNum: number): Promise<boolean> {
  return cdp.evaluate<boolean>(`(() => {
    const t = String(${pageNum});
    const b = Array.from(document.querySelectorAll('.d-pagination-page')).find((x) => { const s = (x.textContent || '').trim(); return s === t || s === t + t; });
    if (b) { b.click(); return true; }
    return false;
  })()`);
}

async function collectNotes(cdp: Cdp, limit: number): Promise<NotePerformance[]> {
  let map = await captureViaRoute(cdp, [ANALYZE_PATH], '/statistics/data-analysis?source=official', (m) => harvestAnalyzeList(m).items.length > 0);
  let { items, total } = harvestAnalyzeList(map);
  const pages = Math.min(Math.ceil((total || ANALYZE_PAGE_SIZE) / ANALYZE_PAGE_SIZE), Math.ceil(limit / ANALYZE_PAGE_SIZE));
  for (let p = 2; p <= pages && items.length < limit; p += 1) {
    const before = items.length;
    if (!(await clickPage(cdp, p))) break;
    map = await pollCapture(cdp, (m) => harvestAnalyzeList(m).items.length > before, 20);
    const next = harvestAnalyzeList(map);
    if (next.items.length <= before) break;
    ({ items, total } = next);
  }
  const want = Math.min(total || items.length, limit);
  if (items.length < want) throw new XhsCollectError('OTHER', `只读到 ${items.length}/${want} 篇笔记，为避免数据残缺已放弃本次同步。`);
  return toNotePerformance(items.slice(0, limit));
}

export interface XhsLiveData {
  profile: CreatorProfile | null;
  notes: NotePerformance[];
  periods: Record<XhsPeriod, { period: XhsPeriod; metrics: CreatorMetric[] }>;
}

/** 一次同步：账号资料 + 7/30 天总览 + 最近笔记。全部只读。 */
export async function fetchLiveXhs(): Promise<XhsLiveData> {
  const home = await inTab(`${CREATOR}/new/home`, async (cdp) => {
    await waitReady(cdp, CREATOR);
    const profile = await getJson(cdp, '/api/galaxy/creator/home/personal_info');
    return { profile, stats: await getJson(cdp, '/api/galaxy/creator/data/note_detail_new') };
  });
  const notes = await inTab(`${CREATOR}/statistics`, (cdp) => collectNotes(cdp, 20));
  return {
    profile: parseProfile(home.profile),
    notes,
    periods: {
      seven: { period: 'seven', metrics: parseStats(home.stats, 'seven') },
      thirty: { period: 'thirty', metrics: parseStats(home.stats, 'thirty') },
    },
  };
}

// ===== 笔记详情行解析（纯函数）=====

function parseNum(s: string): number | undefined {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
}

function parsePercent(s: string): number | undefined {
  // "54.5%" / "8.1%" → 54.5
  const m = /([\d.]+)\s*%/.exec(s);
  return m ? parseFloat(m[1]) : undefined;
}

// 解析 "2026-05-14=1831 | 2026-05-15=15124" → [{date,value}]
function parseTrendExtra(extra: string): Array<{ date: string; value: number }> {
  const out: Array<{ date: string; value: number }> = [];
  const parts = extra.split('|');
  for (const p of parts) {
    const m = /(\d{4}-\d{2}-\d{2})\s*=\s*([\d.]+)/.exec(p.trim());
    if (m) out.push({ date: m[1], value: parseFloat(m[2]) });
  }
  return out;
}

// 解析 "05-14 18:00=77 | 05-14 19:00=57" → [{dateTime,value}]
function parseHourlyExtra(extra: string): Array<{ dateTime: string; value: number }> {
  const out: Array<{ dateTime: string; value: number }> = [];
  const parts = extra.split('|');
  for (const p of parts) {
    const m = /(\d{2}-\d{2} \d{2}:\d{2})\s*=\s*([\d.]+)/.exec(p.trim());
    if (m) out.push({ dateTime: m[1], value: parseFloat(m[2]) });
  }
  return out;
}

// 解析观看来源 extra "曝光 61487 · 观看 4654 · 互动 382"
function parseTrafficExtra(extra: string): { impressions?: number; views?: number; engagements?: number } {
  const out: { impressions?: number; views?: number; engagements?: number } = {};
  let m = /曝光\s*([\d.]+)/.exec(extra);
  if (m) out.impressions = parseFloat(m[1]);
  m = /观看\s*([\d.]+)/.exec(extra);
  if (m) out.views = parseFloat(m[1]);
  m = /互动\s*([\d.]+)/.exec(extra);
  if (m) out.engagements = parseFloat(m[1]);
  return out;
}

export function parseNoteDetailRows(rows: DetailRow[]): Omit<CreatorNoteDetail, 'noteId' | 'fetchedAt' | 'source' | 'rawRows'> {
  const basic: CreatorNoteDetail['basic'] = {};
  const engagement: CreatorNoteDetail['engagement'] = {};
  const dailyTrends: Record<string, Array<{ date: string; value: number }>> = {};
  const hourlyTrends: Record<string, Array<{ dateTime: string; value: number }>> = {};
  const trafficSources: CreatorNoteDetail['trafficSources'] = [];
  const audience: CreatorNoteDetail['audience'] = {
    gender: [],
    ages: [],
    cities: [],
    interests: [],
  };
  let title: string | undefined;
  let publishedAt: string | undefined;

  for (const row of rows) {
    const { section, metric, value, extra } = row;
    if (section === '笔记信息') {
      if (metric === 'title') title = value;
      if (metric === 'published_at') publishedAt = value;
    } else if (section === '基础数据') {
      if (metric === '曝光数') basic.impressions = parseNum(value);
      else if (metric === '观看数') basic.views = parseNum(value);
      else if (metric === '封面点击率') basic.coverClickRate = parsePercent(value);
      else if (metric === '平均观看时长') {
        // "19.2秒" → 19.2
        basic.avgViewTimeSeconds = parseFloat(value) || undefined;
      } else if (metric === '涨粉数') basic.newFollowers = parseNum(value);
    } else if (section === '互动数据') {
      if (metric === '点赞数') engagement.likes = parseNum(value);
      else if (metric === '收藏数') engagement.collects = parseNum(value);
      else if (metric === '评论数') engagement.comments = parseNum(value);
      else if (metric === '分享数') engagement.shares = parseNum(value);
    } else if (section === '趋势数据') {
      if (metric.startsWith('按小时/')) {
        const name = metric.replace('按小时/', '');
        hourlyTrends[name] = parseHourlyExtra(extra);
      } else if (metric.startsWith('按天/')) {
        const name = metric.replace('按天/', '');
        dailyTrends[name] = parseTrendExtra(extra);
      }
    } else if (section === '观看来源') {
      trafficSources.push({
        name: metric,
        percent: parsePercent(value) ?? 0,
        ...parseTrafficExtra(extra),
      });
    } else if (section === '观众画像') {
      const idx = metric.indexOf('/');
      if (idx > 0) {
        const dim = metric.slice(0, idx);
        const name = metric.slice(idx + 1);
        const item = { name, percent: parsePercent(value) ?? 0 };
        if (dim === '性别') audience.gender.push(item);
        else if (dim === '年龄') audience.ages.push(item);
        else if (dim === '城市') audience.cities.push(item);
        else if (dim === '兴趣') audience.interests.push(item);
      }
    }
  }

  return { basic, engagement, dailyTrends, hourlyTrends, trafficSources, audience, title, publishedAt };
}


// ===== 单篇笔记详情 =====

const DETAIL_LABELS: Record<string, string> = { 基础数据: '基础数据', 互动数据: '互动数据' };
const METRIC_LABELS = new Set(['曝光数', '观看数', '封面点击率', '平均观看时长', '涨粉数', '点赞数', '评论数', '收藏数', '分享数']);

const DETAIL_ENDPOINTS = [
  { path: '/api/galaxy/creator/datacenter/note/base', key: 'noteBase' },
  { path: '/api/galaxy/creator/datacenter/note/analyze/audience/trend', key: 'audienceTrend' },
  { path: '/api/galaxy/creator/datacenter/note/audience/source/detail', key: 'audienceSourceDetail' },
  { path: '/api/galaxy/creator/datacenter/note/audience/source', key: 'audienceSource' },
] as const;

export type DetailPayload = Partial<Record<(typeof DETAIL_ENDPOINTS)[number]['key'], Record<string, any>>>;

const TREND_SERIES: Array<[key: string, label: string]> = [
  ['imp_list', '曝光数'], ['view_list', '观看数'], ['view_time_list', '平均观看时长'], ['like_list', '点赞数'],
  ['comment_list', '评论数'], ['collect_list', '收藏数'], ['share_list', '分享数'], ['rise_fans_list', '涨粉数'],
];

function trendStamp(ts: unknown, hourly: boolean): string {
  if (typeof ts !== 'number') return '';
  const d = new Date(ts + 8 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return hourly ? `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:00` : `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

const pct = (v: unknown): string => (v == null ? '' : `${v}%`);

/** 把页面自己请求到的趋势、观看来源、观众画像整理成统一的 DetailRow，交给 parseNoteDetailRows。 */
export function payloadToRows(payload: DetailPayload): DetailRow[] {
  const rows: DetailRow[] = [];
  for (const [bucket, label, hourly] of [['hour', '按小时', true], ['day', '按天', false]] as const) {
    const data = payload.noteBase?.[bucket] as Record<string, any> | undefined;
    for (const [key, name] of TREND_SERIES) {
      const points = data?.[key] as Array<{ date?: number; count?: number; count_with_double?: number }> | undefined;
      const text = (points ?? [])
        .map((p) => { const t = trendStamp(p.date, hourly); const v = p.count_with_double ?? p.count; return t && v != null ? `${t}=${v}` : ''; })
        .filter(Boolean)
        .join(' | ');
      if (text) rows.push({ section: '趋势数据', metric: `${label}/${name}`, value: `${points?.length ?? 0} points`, extra: text });
    }
  }
  for (const s of (payload.audienceSource?.source ?? []) as Array<Record<string, any>>) {
    if (!s.title) continue;
    const extra = [['曝光', s.info?.imp_count], ['观看', s.info?.view_count], ['互动', s.info?.interaction_count]]
      .filter(([, v]) => v != null)
      .map(([k, v]) => `${k} ${v}`)
      .join(' · ');
    rows.push({ section: '观看来源', metric: String(s.title), value: pct(s.value_with_double), extra });
  }
  for (const [group, name] of [['gender', '性别'], ['age', '年龄'], ['city', '城市'], ['interest', '兴趣']] as const) {
    for (const it of (payload.audienceSourceDetail?.[group] ?? []) as Array<Record<string, any>>) {
      if (it.title) rows.push({ section: '观众画像', metric: `${name}/${it.title}`, value: pct(it.value), extra: '' });
    }
  }
  return rows;
}

export interface DetailDom {
  title?: string;
  infoText?: string;
  sections?: Array<{ title: string; metrics: Array<{ label: string; value: string; extra: string }> }>;
}

/** 页面上渲染出来的“基础数据 / 互动数据”卡片 → DetailRow。 */
export function domToRows(dom: DetailDom | null | undefined, noteId: string): DetailRow[] {
  if (!dom) return [];
  const rows: DetailRow[] = [
    { section: '笔记信息', metric: 'note_id', value: noteId, extra: '' },
    { section: '笔记信息', metric: 'title', value: String(dom.title ?? '').trim(), extra: '' },
    { section: '笔记信息', metric: 'published_at', value: /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.exec(dom.infoText ?? '')?.[0] ?? '', extra: '' },
  ];
  for (const s of dom.sections ?? []) {
    if (!DETAIL_LABELS[s.title]) continue;
    for (const m of s.metrics) if (METRIC_LABELS.has(m.label)) rows.push({ section: s.title, metric: m.label, value: m.value, extra: m.extra });
  }
  return rows.some((r) => r.section !== '笔记信息' && r.value) ? rows : [];
}

const DETAIL_DOM_SCRIPT = `(() => {
  const norm = (v) => (v || '').trim();
  const sections = Array.from(document.querySelectorAll('.shell-container')).map((c) => {
    const text = norm(c.innerText);
    const title = text.startsWith('互动数据') ? '互动数据' : text.includes('基础数据') ? '基础数据' : '';
    const metrics = Array.from(c.querySelectorAll('.block-container.block')).map((b) => ({
      label: norm(b.querySelector('.des') && b.querySelector('.des').innerText),
      value: norm(b.querySelector('.content') && b.querySelector('.content').innerText),
      extra: norm(b.querySelector('.text-with-fans') && b.querySelector('.text-with-fans').innerText),
    })).filter((m) => m.label && m.value);
    return { title, metrics };
  }).filter((s) => s.title && s.metrics.length > 0);
  return {
    title: norm(document.querySelector('.note-title') && document.querySelector('.note-title').innerText),
    infoText: norm(document.querySelector('.note-info-content') && document.querySelector('.note-info-content').innerText),
    sections,
  };
})()`;

/** 校验小红书笔记 ID（16 位十六进制，允许 32 位）；采集前必须过这一关。 */
export function isValidNoteId(id: string): boolean {
  return NOTE_ID_RE.test(id);
}

/** 拉取单篇笔记详情。noteId 经白名单校验后才会进入页面脚本。 */
export async function fetchNoteDetail(noteId: string): Promise<Omit<CreatorNoteDetail, 'fetchedAt' | 'source'>> {
  if (!isValidNoteId(noteId)) throw new XhsCollectError('OTHER', '非法的笔记 ID，已拒绝请求。');
  const { payload, dom } = await inTab(`${CREATOR}/statistics`, async (cdp) => {
    const map = await captureViaRoute(
      cdp,
      DETAIL_ENDPOINTS.map((e) => e.path),
      `/statistics/note-detail?noteId=${noteId}`,
      (m) => DETAIL_ENDPOINTS.every((e) => Object.keys(m).some((u) => new URL(u, CREATOR).pathname === e.path)),
    );
    const payload: DetailPayload = {};
    for (const e of DETAIL_ENDPOINTS) {
      const url = Object.keys(map).find((u) => new URL(u, CREATOR).pathname === e.path);
      if (!url) continue;
      if (!map[url].ok) throw new XhsCollectError('OTHER', `小红书详情接口返回 HTTP ${map[url].status}`);
      try {
        const env = JSON.parse(map[url].body) as { data?: Record<string, any> };
        payload[e.key] = env.data ?? (env as Record<string, any>);
      } catch {
        throw new XhsCollectError('OTHER', '小红书详情接口返回了无法解析的内容');
      }
    }
    const dom = await cdp.evaluate<DetailDom | null>(DETAIL_DOM_SCRIPT).catch(() => null);
    return { payload, dom };
  });
  const base = domToRows(dom, noteId);
  if (base.length === 0) throw new XhsCollectError('OTHER', '没有读取到这篇笔记的详情，请检查笔记 ID 和登录状态。');
  const rows = [...base, ...payloadToRows(payload)];
  return { noteId, rawRows: rows, ...parseNoteDetailRows(rows) };
}

// ===== 账号身份验证 =====

export interface LoginAccount {
  loggedIn: boolean;
  username?: string;
  followers?: number;
  /** 账号资料接口里出现过的 24 位十六进制 ID（可能包含公开主页 ID） */
  knownIds?: string[];
}

function hexIds(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === 'string' && /^[0-9a-f]{24}$/.test(value)) out.add(value);
  else if (Array.isArray(value)) value.forEach((v) => hexIds(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => hexIds(v, out));
  return out;
}

/** 当前登录的创作服务平台账号。 */
export async function fetchWhoami(): Promise<LoginAccount> {
  const raw = await inTab(`${CREATOR}/new/home`, async (cdp) => {
    await waitReady(cdp, CREATOR);
    return getJson(cdp, '/api/galaxy/creator/home/personal_info');
  });
  const d = raw.data as Record<string, any> | undefined;
  if (!d?.name) return { loggedIn: false };
  return { loggedIn: true, username: String(d.name), followers: num(d.fans_count), knownIds: [...hexIds(d)] };
}

/** 公开主页上能看到的笔记 ID（用来和创作服务平台的笔记交叉核对账号归属）。 */
export async function fetchPublicUserNotes(userId: string): Promise<string[]> {
  const safe = userId.replace(/[^0-9a-zA-Z]/g, '');
  if (!safe) throw new XhsCollectError('OTHER', '非法用户 ID');
  return inTab(`https://www.xiaohongshu.com/user/profile/${safe}`, async (cdp) => {
    await waitReady(cdp, 'https://www.xiaohongshu.com');
    await sleep(3000);
    const ids = await cdp.evaluate<string[]>(`(() => {
      const html = document.documentElement.innerHTML;
      const out = new Set();
      for (const re of [/\\/user\\/profile\\/${safe}\\/([0-9a-f]{24})/g, /\\/explore\\/([0-9a-f]{24})/g, /"noteId":"([0-9a-f]{24})"/g]) {
        for (const m of html.matchAll(re)) out.add(m[1]);
      }
      return Array.from(out).slice(0, 200);
    })()`);
    return Array.isArray(ids) ? ids.filter(isValidNoteId) : [];
  });
}

/** 创作服务平台里的最近笔记 ID（只取列表，用于账号核对）。 */
async function fetchCreatorNoteIds(): Promise<string[]> {
  return (await inTab(`${CREATOR}/statistics`, (cdp) => collectNotes(cdp, 20))).map((n) => n.id);
}

export interface AccountVerification {
  ok: boolean;
  status: 'verified' | 'mismatch' | 'unconnected' | 'unknown';
  displayName?: string;
  loginFollowers?: number;
  publicNotesCount?: number;
  creatorNotesCount?: number;
  intersectionCount?: number;
  message?: string;
}

const verifyCache = new Map<string, { at: number; value: AccountVerification }>();

/**
 * 账号身份验证：登录的创作服务平台账号名必须匹配目标 displayName，
 * 并且满足其一：创作者笔记与目标公开主页笔记有 ID 交集，或账号资料接口里出现了目标公开主页 ID。
 * 名称可重复，所以不能只看名称。maxAgeMs > 0 时复用最近的结果，避免打开设置页就反复开标签页。
 */
export async function verifyAccountIdentity(opts: { targetDisplayName: string; targetPublicUserId: string; maxAgeMs?: number }): Promise<AccountVerification> {
  const key = `${opts.targetDisplayName}|${opts.targetPublicUserId}`;
  const cached = verifyCache.get(key);
  if (cached && opts.maxAgeMs && Date.now() - cached.at < opts.maxAgeMs) return cached.value;
  const value = await verifyUncached(opts);
  verifyCache.set(key, { at: Date.now(), value });
  return value;
}

async function verifyUncached(opts: { targetDisplayName: string; targetPublicUserId: string }): Promise<AccountVerification> {
  let who: LoginAccount;
  try {
    who = await fetchWhoami();
  } catch (e) {
    return { ok: false, status: 'unconnected', message: `无法获取登录态：${(e as Error).message}` };
  }
  if (!who.loggedIn || !who.username) return { ok: false, status: 'unconnected', message: '采集用的 Chrome 里没有登录小红书创作服务平台（creator.xiaohongshu.com）。' };

  const nameMatch = who.username === opts.targetDisplayName;
  const creatorIds = await fetchCreatorNoteIds().catch(() => [] as string[]);
  const publicIds = await fetchPublicUserNotes(opts.targetPublicUserId).catch(() => [] as string[]);
  const pub = new Set(publicIds);
  const intersectionCount = creatorIds.filter((id) => pub.has(id)).length;
  const idSeen = who.knownIds?.includes(opts.targetPublicUserId) ?? false;
  const detail = { displayName: who.username, loginFollowers: who.followers, publicNotesCount: publicIds.length, creatorNotesCount: creatorIds.length, intersectionCount };

  if (nameMatch && (intersectionCount > 0 || idSeen)) {
    return { ok: true, status: 'verified', ...detail, message: `账号验证通过：名称「${who.username}」匹配，${idSeen && intersectionCount === 0 ? '账号资料里出现了目标主页 ID' : `创作者与公开主页笔记交集 ${intersectionCount} 篇`}。` };
  }
  if (!nameMatch) return { ok: false, status: 'mismatch', ...detail, message: `账号不匹配：Chrome 当前登录「${who.username}」，预期「${opts.targetDisplayName}」。` };
  return { ok: false, status: 'mismatch', ...detail, message: `账号无法确认：名称「${who.username}」匹配，但与公开主页笔记无交集（${intersectionCount} 篇），疑似非目标账号，或公开主页暂时读不到。` };
}

// 类型 re-export（方便其他模块 import）
export type { CreatorProfile, CreatorMetric, NotePerformance };
export type { CreatorNoteDetail, DetailRow } from './types';
