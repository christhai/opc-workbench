import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BusinessMetricsService,
  METRICS,
  MetricsError,
  MetricsStore,
  buildMetricsOverview,
  localDateKey,
  parseWechatText,
  parseXhsText,
  xhsEntries,
  parseZsxq,
  parseZsxqIncome,
  wechatEntries,
  validateEntry,
  zsxqEntries,
  type WechatCollector,
  type XhsCollector,
  type ZsxqCollector,
} from '../src/services/businessMetrics';

const DAY = 86_400_000;
const now = new Date(2026, 9, 27, 12).getTime();

describe('validateEntry', () => {
  it('accepts a manual entry and normalizes it', () => {
    const e = validateEntry({ date: '2026-10-26', metric: 'demo_users', value: '1234.567', note: ' 后台截图 ' }, now);
    expect(e).toEqual({ date: '2026-10-26', metric: 'demo_users', value: 1234.57, origin: 'manual', note: '后台截图' });
  });

  it('rejects bad input', () => {
    const bad = (i: object) => { try { validateEntry(i, now); return null; } catch (e) { return (e as MetricsError).code; } };
    expect(bad({ date: '2026-10-26', metric: 'nope', value: 1 })).toBe('UNKNOWN_METRIC');
    expect(bad({ date: '26-10-2026', metric: 'demo_users', value: 1 })).toBe('BAD_DATE');
    expect(bad({ date: '2026-02-31x', metric: 'demo_users', value: 1 })).toBe('BAD_DATE');
    expect(bad({ date: '2026-12-31', metric: 'demo_users', value: 1 })).toBe('FUTURE_DATE');
    expect(bad({ date: '2020-01-01', metric: 'demo_users', value: 1 })).toBe('OLD_DATE');
    expect(bad({ date: '2026-10-26', metric: 'demo_users', value: 'abc' })).toBe('BAD_VALUE');
    expect(bad({ date: '2026-10-26', metric: 'demo_users', value: -1 })).toBe('BAD_VALUE');
    expect(bad({ date: '2026-10-26', metric: 'demo_users', value: '' })).toBe('BAD_VALUE');
    expect(bad({ date: '2026-10-26', metric: 'demo_users', value: Infinity })).toBe('BAD_VALUE');
  });

  it('has a well-formed metric catalog', () => {
    expect(new Set(METRICS.map((m) => m.id)).size).toBe(METRICS.length);
    for (const line of ['content', 'xhs', 'demo']) expect(METRICS.some((m) => m.line === line)).toBe(true);
    expect(METRICS.filter((m) => m.source === 'auto:zsxq').map((m) => m.id).sort()).toEqual(['zsxq_expired', 'zsxq_income_month', 'zsxq_income_total', 'zsxq_income_year', 'zsxq_join_rate', 'zsxq_members', 'zsxq_preview_visits', 'zsxq_renew_income', 'zsxq_topics', 'zsxq_valid_members']);
    expect(METRICS.filter((m) => m.source === 'auto:wechat').map((m) => m.id).sort()).toEqual(['wechat_articles', 'wechat_followers', 'wechat_new_yesterday', 'wechat_reads_yesterday', 'wechat_shares_yesterday']);
    expect(METRICS.filter((m) => m.source === 'manual').map((m) => m.id).sort()).toEqual(['demo_revenue', 'demo_users', 'demo_visitors']);
  });
});

describe('store, overview and service', () => {
  let dir: string;
  let store: MetricsStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'metrics-'));
    store = new MetricsStore(join(dir, 'm.sqlite'));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('upserts per (date, metric) and builds deltas, age and staleness', () => {
    const d = (n: number) => localDateKey(now - n * DAY);
    const svc = new BusinessMetricsService(store);
    svc.record({ date: d(14), metric: 'demo_visitors', value: 1000 }, now);
    svc.record({ date: d(7), metric: 'demo_visitors', value: 1040 }, now);
    svc.record({ date: d(7), metric: 'demo_visitors', value: 1050 }, now);
    svc.record({ date: d(0), metric: 'demo_users', value: 12 }, now);
    const o = buildMetricsOverview(store, now);
    const wf = o.metrics.find((m) => m.id === 'demo_visitors')!;
    expect(wf.series.map((s) => s.value)).toEqual([1000, 1050]);
    expect(wf.latest?.value).toBe(1050);
    expect(wf.delta).toBe(50);
    expect(wf.ageDays).toBe(7);
    expect(wf.stale).toBe(false);
    const prem = o.metrics.find((m) => m.id === 'demo_users')!;
    expect(prem).toMatchObject({ ageDays: 0, delta: null, stale: false });
    const none = o.metrics.find((m) => m.id === 'demo_revenue')!;
    expect(none).toMatchObject({ latest: null, stale: true, ageDays: null });
    expect(svc.overview(now).metrics).toHaveLength(METRICS.length);
  });

  it('refuses manual entry for auto metrics', () => {
    const svc = new BusinessMetricsService(store);
    expect(() => svc.record({ date: localDateKey(now), metric: 'zsxq_members', value: 5 }, now)).toThrow(/自动采集/);
    expect(() => svc.record({ date: localDateKey(now), metric: 'zsxq_income_month', value: 5 }, now)).toThrow(/自动采集/);
    expect(() => svc.record({ date: localDateKey(now), metric: 'wechat_followers', value: 5 }, now)).toThrow(/自动采集/);
  });

  const zsxqOk: ZsxqCollector = async () => ({ members: 78, topics: 469, digests: 72, files: 47, expired: 63, priceYuan: 199 });
  const wechatOk: WechatCollector = async () => ({ followers: 7392, readers: 872, shares: 90, newFollowers: 22, articles: 247, statDate: '2026-10-26' });
  const xhsOk: XhsCollector = async () => ({ followers: 116, likesAndCollects: 654, periodFrom: '10-27', periodTo: '11-02', impressions: 7949, views: 874, ctrPct: 11.6, likes: 25, comments: 0, collects: 37, shares: 7, netFollowers: 13, profileVisits: 23, updatedAt: '2026-11-03 17:00' });
  const make = (z: ZsxqCollector, w: WechatCollector = wechatOk, x: XhsCollector = xhsOk) =>
    new BusinessMetricsService(store, { cdpUrl: 'x', groupId: '123456' }, fetch, z, { cdpUrl: 'x' }, w, { cdpUrl: 'x' }, x);

  it('collects each source once per day and records failures without breaking the overview', async () => {
    let zCalls = 0;
    let fail = false;
    const z: ZsxqCollector = async (...a) => { zCalls += 1; if (fail) throw new MetricsError('ZSXQ_NOT_LOGGED_IN', '未登录'); return zsxqOk(...a); };
    const svc = make(z);
    expect((await svc.collectIfStale(now)).sort()).toEqual(['wechat', 'xhs', 'zsxq']);
    expect(await svc.collectIfStale(now)).toEqual([]);
    expect(zCalls).toBe(1);
    const o = svc.overview(now);
    expect(o.metrics.find((m) => m.id === 'zsxq_members')!.latest).toMatchObject({ value: 78, origin: 'auto' });
    expect(o.metrics.find((m) => m.id === 'zsxq_expired')!.latest?.value).toBe(63);
    expect(o.collect.zsxq).toMatchObject({ running: false, lastError: null });
    expect(o.metrics.find((m) => m.id === 'wechat_followers')!.latest?.value).toBe(7392);
    expect(o.metrics.find((m) => m.id === 'xhs_impressions_7d')!.latest).toMatchObject({ value: 7949, origin: 'auto' });
    expect(o.metrics.find((m) => m.id === 'xhs_followers')!.line).toBe('xhs');
    expect(o.metrics.find((m) => m.id === 'wechat_reads_yesterday')!.latest).toMatchObject({ value: 872, date: '2026-10-26' });
    fail = true;
    expect((await svc.collectIfStale(now + DAY)).sort()).toEqual(['wechat', 'xhs']);
    expect(svc.overview(now + DAY).collect.zsxq.lastError).toContain('未登录');
    expect(svc.overview(now + DAY).collect.wechat.lastError).toBeNull();
    expect(svc.overview(now + DAY).metrics.find((m) => m.id === 'zsxq_members')!.latest?.value).toBe(78);
  });

  it('shares one in-flight collection per source', async () => {
    let calls = 0;
    const z: ZsxqCollector = async (...a) => { calls += 1; await new Promise((r) => setTimeout(r, 20)); return zsxqOk(...a); };
    const svc = make(z);
    await Promise.all([svc.collectZsxq(now), svc.collectZsxq(now)]);
    expect(calls).toBe(1);
  });
});

describe('zsxq parsing', () => {
  const group = { resp_data: { group: { name: 'SECRET-NAME', owner: { name: 'SECRET-OWNER' }, statistics: { members: { count: 78 }, topics: { topics_count: 469, digests_count: 72 }, files: { count: 47 } }, policies: { payment: { amount: 19900 } } } } };
  const stats = { resp_data: { topics_count: 469, privileged: { expired_count: 63 } } };

  it('extracts only aggregate numbers', () => {
    const snap = parseZsxq(group, stats);
    expect(snap).toEqual({ members: 78, topics: 469, digests: 72, files: 47, expired: 63, priceYuan: 199 });
    expect(JSON.stringify(snap)).not.toContain('SECRET');
    expect(zsxqEntries(snap, now).map((e) => [e.metric, e.value, e.origin])).toEqual([['zsxq_members', 78, 'auto'], ['zsxq_expired', 63, 'auto'], ['zsxq_topics', 469, 'auto']]);
  });

  it('fails clearly on an unexpected payload and tolerates missing stats', () => {
    expect(() => parseZsxq({ resp_data: {} }, null)).toThrow(/格式/);
    expect(parseZsxq(group, null).expired).toBe(0);
  });
});

const XHS_TEXT = '创作服务平台 云原生SRE 发布笔记 首页 笔记管理 云原生SRE 6 关注数 116 粉丝数 654 获赞与收藏 小红书账号: 12345678901 笔记数据总览 直播数据总览 统计周期 10-27 至 11-02 近7日 近30日 曝光数 7,949 环比+1706% 观看数 874 环比+965% 封面点击率 11.6% 环比+36% 视频完播率 12.5% 环比+24% 点赞数 25 环比+400% 评论数 0 环比- 收藏数 37 环比+3600% 分享数 7 环比- 净涨粉 13 环比- 新增关注 13 环比- 取消关注 1 环比- 主页访客 23 环比+360% 最新笔记 查看详情 数据最后更新时间 2026-11-03 17:00 Claude 挖出的Linux 内核 9.8 分漏洞';

describe('小红书创作中心首页解析', () => {
  it('reads the account totals and the 7-day overview from the visible text', () => {
    const snap = parseXhsText(XHS_TEXT);
    expect(snap).toEqual({ followers: 116, likesAndCollects: 654, periodFrom: '10-27', periodTo: '11-02', impressions: 7949, views: 874, ctrPct: 11.6, likes: 25, comments: 0, collects: 37, shares: 7, netFollowers: 13, profileVisits: 23, updatedAt: '2026-11-03 17:00' });
    const entries = xhsEntries(snap, now);
    expect(entries.map((e) => [e.metric, e.value])).toEqual([
      ['xhs_followers', 116], ['xhs_likes_collects', 654], ['xhs_impressions_7d', 7949], ['xhs_views_7d', 874], ['xhs_ctr_7d', 11.6], ['xhs_likes_7d', 25],
      ['xhs_collects_7d', 37], ['xhs_comments_7d', 0], ['xhs_shares_7d', 7], ['xhs_net_followers_7d', 13], ['xhs_profile_visits_7d', 23],
    ]);
    expect(entries.find((e) => e.metric === 'xhs_impressions_7d')!.note).toBe('统计周期 10-27 至 11-02，数据更新于 2026-11-03 17:00');
    expect(entries.find((e) => e.metric === 'xhs_followers')!.note).toBeNull();
    expect(entries.every((e) => e.origin === 'auto' && e.date === localDateKey(now))).toBe(true);
    expect(METRICS.filter((m) => m.source === 'auto:xhs').map((m) => m.id)).toEqual(entries.map((e) => e.metric));
  });

  it('keeps going when some numbers are missing, and refuses a page it does not understand', () => {
    const partial = parseXhsText('笔记数据总览 曝光数 100 环比- 主页访客 3');
    expect(partial).toMatchObject({ impressions: 100, profileVisits: 3, views: null, followers: null, periodFrom: null, updatedAt: null });
    expect(xhsEntries(partial, now).map((e) => e.metric)).toEqual(['xhs_impressions_7d', 'xhs_profile_visits_7d']);
    expect(parseXhsText(XHS_TEXT.replace('净涨粉 13', '净涨粉 -2')).netFollowers).toBe(-2);
    expect(() => parseXhsText('扫码登录 手机号登录')).toThrow(/页面可能改版/);
    const notLoadedYet = parseXhsText(XHS_TEXT.replace('116 粉丝数 654 获赞与收藏', '0 粉丝数 0 获赞与收藏'));
    expect(notLoadedYet).toMatchObject({ followers: null, likesAndCollects: null, impressions: 7949 });
    expect(xhsEntries(notLoadedYet, now).map((e) => e.metric)).not.toContain('xhs_followers');
  });
});

describe('wechat dashboard parsing', () => {
  const text = '首页\n内容管理\n云原生SRE\n原创内容\n247\n总用户数\n7,392\n+352\n昨日阅读(人)\n872\n68%\n昨日分享(人)\n90\n73%\n昨日新增关注(人)\n22\n数据统计时间: 10月26日 00:00 - 24:00, 数据对比时间：前日';

  it('extracts the summary numbers and the stat date', () => {
    const snap = parseWechatText(text, now);
    expect(snap).toEqual({ followers: 7392, readers: 872, shares: 90, newFollowers: 22, articles: 247, statDate: '2026-10-26' });
    const entries = wechatEntries(snap, now);
    expect(entries.map((e) => [e.metric, e.value, e.date])).toEqual([
      ['wechat_followers', 7392, '2026-10-27'],
      ['wechat_new_yesterday', 22, '2026-10-26'],
      ['wechat_reads_yesterday', 872, '2026-10-26'],
      ['wechat_shares_yesterday', 90, '2026-10-26'],
      ['wechat_articles', 247, '2026-10-27'],
    ]);
  });

  it('still records followers when WeChat says the yesterday statistics are delayed', () => {
    const delayed = '云原生SRE\n原创内容\n247\n总用户数\n7,408\n+368\n由于系统原因，数据统计存在延时，请稍后查看。';
    const snap = parseWechatText(delayed, now);
    expect(snap).toEqual({ followers: 7408, readers: null, shares: null, newFollowers: null, articles: 247, statDate: null });
    expect(wechatEntries(snap, now).map((e) => [e.metric, e.value])).toEqual([['wechat_followers', 7408], ['wechat_articles', 247]]);
  });

  it('handles year rollover and fails clearly on a changed page', () => {
    const jan = new Date(2027, 0, 1, 12).getTime();
    expect(parseWechatText(text.replace('10月26日', '12月31日'), jan).statDate).toBe('2026-12-31');
    expect(() => parseWechatText('登录 扫码登录', now)).toThrow(/页面可能改版/);
  });
});

describe('zsxq income (dashboard API)', () => {
  const overview = { resp_data: { overview: { incomes: { total: { total_net_amount: 612345, this_month_net_amount: 15840, this_year_net_amount: 91234, last_year_net_amount: 210240 }, renewal_fee: { total_net_amount: 32143 }, membership_fee: { total_net_amount: 590240 } } } } };
  const members = { resp_data: { overview: { analysis: { weekly_active_funnel: { unexpired_count: 15, unexpired_active_count: 6 } } } } };
  const preview = { resp_data: { funnel: { completion_rate: 4.88, visited_count: 41, clicked_join_button_count: 3, paid_count: 2 } } };

  it('converts fen to yuan and keeps only aggregates', () => {
    const inc = parseZsxqIncome(overview, members, preview);
    expect(inc).toEqual({ totalYuan: 6123.45, monthYuan: 158.4, yearYuan: 912.34, renewTotalYuan: 321.43, validMembers: 15, previewVisits30d: 41, joinRate30d: 4.88 });
    const snap = { members: 78, topics: 469, digests: 72, files: 47, expired: 63, priceYuan: 199, income: inc };
    expect(zsxqEntries(snap, now).map((e) => [e.metric, e.value])).toEqual([
      ['zsxq_members', 78], ['zsxq_expired', 63], ['zsxq_topics', 469],
      ['zsxq_income_total', 6123.45], ['zsxq_income_month', 158.4], ['zsxq_income_year', 912.34], ['zsxq_renew_income', 321.43],
      ['zsxq_valid_members', 15], ['zsxq_preview_visits', 41], ['zsxq_join_rate', 4.88],
    ]);
  });

  it('tolerates missing optional parts and fails clearly without the main overview', () => {
    expect(parseZsxqIncome(overview, null, null)).toMatchObject({ validMembers: null, previewVisits30d: null, joinRate30d: null });
    expect(() => parseZsxqIncome({ resp_data: {} }, members, preview)).toThrow(/格式/);
    expect(() => parseZsxqIncome(null, null, null)).toThrow(/格式/);
    const noIncome = { members: 1, topics: 2, digests: 0, files: 0, expired: 0, priceYuan: null, income: null, incomeError: '读不到' };
    expect(zsxqEntries(noIncome, now).map((e) => e.metric)).toEqual(['zsxq_members', 'zsxq_expired', 'zsxq_topics']);
  });

  it('keeps member metrics and shows why income is missing when the account has no income permission', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metrics-'));
    const store = new MetricsStore(join(dir, 'm.sqlite'));
    const denied: ZsxqCollector = async () => ({ members: 78, topics: 469, digests: 72, files: 47, expired: 63, priceYuan: 199, income: null, incomeError: '读不到星球收入数据：登录的账号需要是星主、合伙人或管理员' });
    const svc = new BusinessMetricsService(store, { cdpUrl: 'x', groupId: '123456' }, fetch, denied, { cdpUrl: 'x' }, async () => ({ followers: 1, readers: null, shares: null, newFollowers: null, articles: null, statDate: null }), { cdpUrl: 'x' }, async () => { throw new MetricsError('XHS_NOT_LOGGED_IN', 'x'); });
    await svc.collectZsxq(now);
    const o = svc.overview(now);
    expect(o.metrics.find((m) => m.id === 'zsxq_members')!.latest?.value).toBe(78);
    expect(o.metrics.find((m) => m.id === 'zsxq_income_month')!.latest).toBeNull();
    expect(o.collect.zsxq.lastError).toContain('合伙人');
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('collectAll', () => {
  it('runs every collector and never throws, keeping each source error separate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metrics-'));
    const store = new MetricsStore(join(dir, 'm.sqlite'));
    const ok = async () => ({ members: 78, topics: 1, digests: 0, files: 0, expired: 63, priceYuan: null });
    const svc = new BusinessMetricsService(
      store, { cdpUrl: 'x', groupId: '123456' }, fetch, ok,
      { cdpUrl: 'x' }, async () => ({ followers: 7408, readers: null, shares: null, newFollowers: null, articles: null, statDate: null }),
      { cdpUrl: 'x' }, async () => { throw new MetricsError('XHS_NOT_LOGGED_IN', '小红书未登录'); },
    );
    await expect(svc.collectAll(now)).resolves.toBeUndefined();
    const o = svc.overview(now);
    expect(o.metrics.find((m) => m.id === 'zsxq_members')!.latest?.value).toBe(78);
    expect(o.metrics.find((m) => m.id === 'wechat_followers')!.latest?.value).toBe(7408);
    expect(o.collect.wechat.lastError).toBeNull();
    expect(o.collect.xhs.lastError).toContain('小红书未登录');
    expect(o.collect.zsxq.lastError).toBeNull();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
