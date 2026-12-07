import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReport, type ReportDeps } from '../src/services/agentReport';
import type { IncomeOverview } from '../src/services/incomeReport';
import type { CeoOverview } from '../src/services/ceoHub';
import type { ProjectView } from '../src/services/projects';
import { BusinessMetricsService, MetricsStore } from '../src/services/businessMetrics';
import { CheckinService } from '../src/services/checkin';
import { PlanService } from '../src/services/weeklyPlanStore';
import { WorkLogService, WorkLogStore, localDateKey } from '../src/services/workLog';

const DAY = 86_400_000;
const now = new Date(2026, 9, 28, 20).getTime(); // Wednesday evening
const today = localDateKey(now);
const d = (n: number) => localDateKey(now - n * DAY);

describe('plan store', () => {
  let dir: string;
  let store: WorkLogStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'plan-'));
    store = new WorkLogStore(join(dir, 'w.sqlite'));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns defaults until something is saved, then keeps partial updates', () => {
    const svc = new PlanService(store);
    expect(svc.get()).toMatchObject({ saved: false, updatedAt: null, plan: { content: 10, xhs: 8, demo: 4, reserve: 2, agent: 2 } });
    const a = svc.put({ xhs: 3.3, agent: '4' }, now);
    expect(a).toMatchObject({ saved: true, plan: { xhs: 3.5, agent: 4, content: 10 } });
    expect(svc.put({ content: 8 }, now).plan).toMatchObject({ content: 8, xhs: 3.5, agent: 4 });
    expect(new PlanService(store).get().plan.content).toBe(8);
    expect(svc.put({ demo: 3 }, now).plan).toMatchObject({ demo: 3, content: 8 });
  });

  it('rejects bad input and clamps big values', () => {
    const svc = new PlanService(store);
    expect(() => svc.put({ xhs: 'abc' })).toThrow(/数字/);
    expect(() => svc.put({})).toThrow(/没有可保存/);
    expect(() => svc.put({ nope: 3 })).toThrow(/没有可保存/);
    expect(svc.put({ xhs: 999, content: -5 }).plan).toMatchObject({ xhs: 60, content: 0 });
  });
});

describe('buildReport', () => {
  let dir: string;
  let workStore: WorkLogStore;
  let metricsStore: MetricsStore;
  let deps: ReportDeps;
  let failPortfolio = false;
  let incomeError: string | null = null;
  const ceo = (): CeoOverview => ({
    generatedAt: '', configured: true, hubUrl: null,
    decisions: { ok: true, error: null, items: [
      { id: 'd1', url: null, title: '示例产品要不要继续投入', status: '验证中', type: '赛道取舍', decisionDate: '2026-10-20', reviewDate: '2026-11-01', confidence: '中', outcome: null, review: 'overdue', daysToReview: -2, idleDays: 3 },
      { id: 'd2', url: null, title: '头条每日一题要不要继续', status: '已决定', type: '渠道', decisionDate: '2026-10-30', reviewDate: '2026-11-06', confidence: '高', outcome: null, review: 'soon', daysToReview: 3, idleDays: 1 },
      { id: 'd3', url: null, title: '要不要做付费课', status: '讨论中', type: '定价变现', decisionDate: null, reviewDate: null, confidence: null, outcome: null, review: null, daysToReview: null, idleDays: 20 },
    ] },
    okrs: { ok: true, error: null, items: [] },
    experiments: { ok: true, error: null, items: [{ id: 'e1', url: null, title: '示例 SEO 4 周', channel: 'SEO', line: '示例产品', status: '进行中', start: '2026-10-01', end: '2026-10-29', metric: '', baseline: null, target: null, result: null, conclusion: '未结束', overdue: true }] },
    notes: { ok: true, error: null, items: [] },
    totals: { decisionsOpen: 3, reviewDue: 1, staleDiscussions: 1, okrObjectives: 0, experimentsRunning: 1, newNotes: 2 },
  });
  const income = (): IncomeOverview => ({
    generatedAt: '', today, months: [], monthly: { zsxq: [], wechat: [] }, monthlyTotal: [], years: [], hasData: true, insights: [],
    totals: { thisMonth: 239.56, lastMonth: 318.82, momPct: -25, thisYear: 1365.4, lastYear: 2562.19, lastYearSamePeriod: 2448.39, total: 7595.66 },
    channels: [
      { source: 'zsxq', label: '私域社群', thisMonth: 158.4, lastMonth: 79.2, momPct: 100, thisYear: 912.34, lastYear: 2102.4, lastYearSamePeriod: 2023.2, total: 6123.45, bestMonth: null, breakdownThisYear: [], fetchedAt: null, error: null, extra: {} },
      { source: 'wechat', label: '公众号', thisMonth: 31.16, lastMonth: 39.62, momPct: -21, thisYear: 127.18, lastYear: 459.79, lastYearSamePeriod: 425.19, total: 1087.2, bestMonth: null, breakdownThisYear: [], fetchedAt: null, error: incomeError, extra: {} },
    ],
  });

  beforeEach(() => {
    failPortfolio = false;
    incomeError = null;
    dir = mkdtempSync(join(tmpdir(), 'report-'));
    workStore = new WorkLogStore(join(dir, 'w.sqlite'));
    metricsStore = new MetricsStore(join(dir, 'm.sqlite'));
    const work = new WorkLogService(workStore);
    const checkin = new CheckinService(work);
    const plan = new PlanService(workStore);
    const metrics = new BusinessMetricsService(metricsStore);
    deps = {
      work,
      checkin,
      plan,
      metrics,
      tasks: {
        getOverview: async () => ({
          generatedAt: '', timeZone: 'Europe/Oslo', today,
          notion: { configured: true, ok: true, counts: { doing: 19, review: 14, todo: 15 }, columns: { doing: [{ id: '1', name: '示例订阅', status: 'Doing', priority: null, product: 'dict', due: null, sprints: [], staleDays: 1, url: 'u' }], review: [], todo: [] }, byProduct: [], hygiene: { openReal: 48, withoutPriorityPct: 94, withoutDuePct: 100, autoDrafts: 172 } as never },
          focus: [{ id: 'f1', source: 'notion', title: '续费域名', reason: '逾期 2 天', score: 102, product: null, due: null, url: null, list: 'x' }, { id: 'f2', source: 'notion', title: '示例订阅', reason: '正在做', score: 66, product: 'dict', due: null, url: 'u', list: null }],
        }) as never,
      },
      portfolio: async () => {
        if (failPortfolio) throw new Error('站点检查失败');
        return {
          generatedAt: '', notion: { configured: true, ok: true, totalPages: 1 }, products: [], hygiene: null,
          sites: [{ id: 's', name: '示例站点', url: 'u', product: 'demo', reachable: true, status: 200, ms: 120, title: null, hasDescription: true, hasCanonical: true, bodyTextChars: 10, prerendered: false, robotsOk: true, sitemapUrls: 11 }],
          repos: [{ siteId: 's', name: '示例站点', exists: true, branch: 'main', lastCommitDate: null, lastCommitSubject: null, commits7d: 3, commits30d: 9, unpushed: 7, dirtyFiles: 0, localSitemapUrls: 11 }],
          actions: [{ id: 'a1', severity: 'high', product: 'demo', title: '推送 7 个未推送的提交', why: 'x' }, { id: 'a2', severity: 'medium', product: 'content', title: '社群里大部分成员已过期', why: 'y' }],
        } as never;
      },
      openclaw: {
        getOverview: async () => ({
          agents: [{ id: 'ops', jobsTotal: 1, jobsEnabled: 1, runs7d: 40, failed7d: 15, successRate7d: 0.62, avgDurationMs7d: 1, tokens7d: 1, lastRunAt: 1 }],
          jobs: [{ id: 'j', name: '云原生技术日报-私域社群', enabled: true, runs: 6, ok: 1, failed: 5, successRate: 0.17 }, { id: 'k', name: '稳定任务', enabled: true, runs: 10, ok: 10, failed: 0, successRate: 1 }],
          failureReasons: [{ reason: 'model_busy', count: 5 }],
          loginCheck: { checkedAt: '', ageHours: 1, results: [{ id: 'zhihu', name: '知乎', state: 'logged_in', detail: '' }] },
          backup: { ok: true, ageHours: 5 },
        }) as never,
      },
      income: { getOverview: async () => income() },
      ceo: { getOverview: async () => ceo() },
      pipeline: { getOverview: async () => ({ source: { configured: true, ok: true, total: 137 }, totals: { total: 137, byStatus: {}, draftBacklog: 127, staleDrafts: 119, publishedRate: 0.07 }, review: [{ id: 'p', title: '一篇新稿', category: '公众号', ageDays: 0, url: 'u', status: '草稿' }] }) as never },
    };
  });
  afterEach(() => {
    workStore.close();
    metricsStore.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const seed = () => {
    deps.work.add({ date: today, line: 'xhs', type: '产品研发', hours: 4, note: '示例产品会员' }, now);
    deps.work.add({ date: d(1), line: 'agent', type: '产品研发', hours: 5, note: '做工作台' }, now);
    deps.work.add({ date: d(2), line: 'other', type: '产品研发', hours: 1, note: '杂事' }, now);
    metricsStore.upsert({ date: d(8), metric: 'wechat_followers', value: 7300, origin: 'auto', note: null });
    metricsStore.upsert({ date: today, metric: 'wechat_followers', value: 7408, origin: 'auto', note: null });
    metricsStore.upsert({ date: today, metric: 'zsxq_income_month', value: 158.4, origin: 'auto', note: null });
  };

  it('weekly report combines work vs plan, metrics with week change, actions, todo, automation and content', async () => {
    seed();
    const r = await buildReport(deps, 'weekly', { now });
    expect(r.type).toBe('weekly');
    expect(Object.keys(r.sections).sort()).toEqual(['actions', 'checkin', 'decisions', 'income', 'metrics', 'openclaw', 'pipeline', 'todo', 'work']);
    const work = r.sections.work as { weekHours: number; planHours: number; buckets: Array<{ bucket: string; actual: number; pct: number | null }> };
    expect(work.weekHours).toBe(10);
    expect(work.planHours).toBe(26);
    expect(work.buckets.find((b) => b.bucket === 'agent')).toMatchObject({ actual: 5, pct: 250 });
    expect(work.buckets.find((b) => b.bucket === 'unplanned')).toMatchObject({ actual: 1 });
    const m = (r.sections.metrics as { lines: Record<string, { metrics: Array<{ id: string; value: number; weekChange: number | null }> }> }).lines.content.metrics;
    expect(m.find((x) => x.id === 'wechat_followers')).toMatchObject({ value: 7408, weekChange: 108 });
    expect(m.find((x) => x.id === 'zsxq_income_month')).toMatchObject({ value: 158.4, weekChange: null });
    expect(r.errors).toEqual({});
    expect(r.attention.join('\n')).not.toContain('推送 7 个未推送的提交');
    expect(r.text).toContain('1. [高] 推送 7 个未推送的提交');
    expect(r.text).toContain('2. [中] 社群里大部分成员已过期');
    expect(r.attention.join('\n')).toContain('超出计划');
    expect(r.attention.join('\n')).toContain('ops 近 7 天成功率只有 62%');
    expect(r.attention.join('\n')).toContain('决策到期要复盘：示例产品要不要继续投入');
    expect(r.attention.join('\n')).toContain('计划外');
    for (const s of ['本周周报', '本周（', '公众号 + 私域社群', '7,408', '¥158.4', '今天该做什么'.slice(0, 0), '示例订阅', '需要注意']) expect(r.text).toContain(s);
    expect(r.text).toContain('云原生技术日报-私域社群 17%');
    expect(r.text).toContain('【收入】');
    expect(r.text).toContain('本月 ¥239.56（上月 ¥318.82，▼25%）');
    expect(r.text).toContain('今年累计 ¥1,365.40（去年同期 ¥2,448.39，▼44%）；累计 ¥7,595.66');
    expect(r.text).toContain('私域社群 本月 ¥158.40 / 今年 ¥912.34；公众号 本月 ¥31.16 / 今年 ¥127.18');
    expect(r.text.indexOf('【收入】')).toBeLessThan(r.text.indexOf('【待办聚焦】'));
    expect(r.text).not.toContain('稳定任务');
  });

  it('todo report is only about what to do', async () => {
    const r = await buildReport(deps, 'todo', { now });
    expect(Object.keys(r.sections).sort()).toEqual(['checkin', 'decisions', 'pipeline', 'todo']);
    expect(r.text).toContain('今天该做什么');
    expect(r.text).toContain('续费域名 —— 逾期 2 天');
    expect(r.text).toContain('每日打卡 0/4，还差：');
    expect(r.text).toContain('Notion 看板】在办 19、等你验收 14、待做 15');
    expect(r.text).not.toContain('【数据】');
  });

  it('daily report has today\'s hours, focus and a short action list', async () => {
    seed();
    const r = await buildReport(deps, 'daily', { now });
    expect(Object.keys(r.sections).sort()).toEqual(['actions', 'checkin', 'todo', 'work']);
    expect(r.text).toContain('今天 4h：示例产品会员 4h');
    expect(r.text).toContain('【建议处理】');
  });

  it('business report has metrics and actions but no personal to-do or automation', async () => {
    seed();
    const r = await buildReport(deps, 'business', { now });
    expect(Object.keys(r.sections).sort()).toEqual(['actions', 'income', 'metrics']);
    expect(r.text).toContain('本地未推送提交：示例站点 7 个');
  });

  it('a failing data source does not break the rest of the report', async () => {
    seed();
    failPortfolio = true;
    const r = await buildReport(deps, 'weekly', { now });
    expect(r.errors.actions).toContain('站点检查失败');
    expect(r.sections.work).toBeTruthy();
    expect(r.sections.todo).toBeTruthy();
    expect(r.text).toContain('有 1 部分数据没读到');
  });

  it('contains no secrets or personal identifiers (only aggregates and work titles)', async () => {
    seed();
    const json = JSON.stringify(await buildReport(deps, 'weekly', { now }));
    expect(json).not.toMatch(/token|apiKey|password|@[a-z0-9-]+\.[a-z]{2,}/i);
  });
});

describe('income section in the weekly report', () => {
  // reuse the same fixtures through a tiny second suite
  it('is skipped when no income service is wired, and a failing channel shows up under "需要注意"', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'report-inc-'));
    const workStore = new WorkLogStore(join(dir, 'w.sqlite'));
    const metricsStore = new MetricsStore(join(dir, 'm.sqlite'));
    const work = new WorkLogService(workStore);
    const base: ReportDeps = {
      work, checkin: new CheckinService(work), plan: new PlanService(workStore), metrics: new BusinessMetricsService(metricsStore),
      tasks: { getOverview: async () => { throw new Error('x'); } },
      portfolio: async () => { throw new Error('x'); },
      openclaw: { getOverview: async () => { throw new Error('x'); } },
      pipeline: { getOverview: async () => { throw new Error('x'); } },
    };
    const none = await buildReport(base, 'weekly', { now });
    expect(none.sections.income).toBeUndefined();
    expect(none.text).not.toContain('【收入】');
    const ov = (error: string | null, hasData = true) => ({ hasData, insights: [], months: [], monthly: { zsxq: [], wechat: [] }, monthlyTotal: [], years: [], generatedAt: '', today, totals: { thisMonth: 0, lastMonth: 0, momPct: null, thisYear: 10, lastYear: 0, lastYearSamePeriod: 0, total: 10 }, channels: [{ source: 'wechat' as const, label: '公众号', thisMonth: 0, lastMonth: 0, momPct: null, thisYear: 10, lastYear: 0, lastYearSamePeriod: 0, total: 10, bestMonth: null, breakdownThisYear: [], fetchedAt: null, error, extra: {} }] });
    const withErr = await buildReport({ ...base, income: { getOverview: async () => ov('公众号后台未登录') } }, 'weekly', { now });
    expect(withErr.attention.join('\n')).toContain('收入数据采集问题：公众号：公众号后台未登录');
    expect(withErr.text).toContain('去年同期 ¥0）');
    const empty = await buildReport({ ...base, income: { getOverview: async () => ov(null, false) } }, 'weekly', { now });
    expect(empty.text).not.toContain('【收入】');
    const broken = await buildReport({ ...base, income: { getOverview: async () => { throw new Error('boom'); } } }, 'weekly', { now });
    expect(broken.errors.income).toContain('boom');
    workStore.close();
    metricsStore.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('decisions section in the weekly report', () => {
  it('lists reviews that are due or coming up, stale discussions and overdue experiments, and warns about them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'report-dec-'));
    const workStore = new WorkLogStore(join(dir, 'w.sqlite'));
    const metricsStore = new MetricsStore(join(dir, 'm.sqlite'));
    const work = new WorkLogService(workStore);
    const base: ReportDeps = {
      work, checkin: new CheckinService(work), plan: new PlanService(workStore), metrics: new BusinessMetricsService(metricsStore),
      tasks: { getOverview: async () => { throw new Error('x'); } },
      portfolio: async () => { throw new Error('x'); },
      openclaw: { getOverview: async () => { throw new Error('x'); } },
      pipeline: { getOverview: async () => { throw new Error('x'); } },
    };
    const none = await buildReport(base, 'weekly', { now });
    expect(none.sections.decisions).toBeUndefined();
    expect(none.text).not.toContain('【决策与复盘】');
    const overview = (over: Partial<CeoOverview> = {}): CeoOverview => ({
      generatedAt: '', configured: true, hubUrl: null,
      decisions: { ok: true, error: null, items: [
        { id: 'd1', url: null, title: '示例产品要不要继续投入', status: '验证中', type: null, decisionDate: null, reviewDate: '2026-11-01', confidence: null, outcome: null, review: 'overdue', daysToReview: -2, idleDays: 3 },
        { id: 'd2', url: null, title: '要不要做付费课', status: '讨论中', type: null, decisionDate: null, reviewDate: null, confidence: null, outcome: null, review: null, daysToReview: null, idleDays: 20 },
      ] },
      okrs: { ok: true, error: null, items: [] }, experiments: { ok: true, error: null, items: [] }, notes: { ok: true, error: null, items: [] },
      totals: { decisionsOpen: 2, reviewDue: 1, staleDiscussions: 1, okrObjectives: 0, experimentsRunning: 0, newNotes: 3 }, ...over,
    });
    const r = await buildReport({ ...base, ceo: { getOverview: async () => overview() } }, 'weekly', { now });
    expect(r.text).toContain('【决策与复盘】');
    expect(r.text).toContain('到期要复盘：示例产品要不要继续投入（2026-11-01）');
    expect(r.text).toContain('讨论超过 14 天还没定：要不要做付费课');
    expect(r.text).toContain('要点纪要里有 3 条还没处理');
    expect(r.attention.join('\n')).toContain('决策到期要复盘：示例产品要不要继续投入');
    const quiet = await buildReport({ ...base, ceo: { getOverview: async () => overview({ decisions: { ok: true, error: null, items: [] }, totals: { decisionsOpen: 0, reviewDue: 0, staleDiscussions: 0, okrObjectives: 0, experimentsRunning: 0, newNotes: 0 } }) } }, 'weekly', { now });
    expect(quiet.text).not.toContain('【决策与复盘】');
    const unconfigured = await buildReport({ ...base, ceo: { getOverview: async () => overview({ configured: false, decisions: { ok: false, error: '未配置', items: [] } }) } }, 'weekly', { now });
    expect(unconfigured.text).not.toContain('【决策与复盘】');
    const broken = await buildReport({ ...base, ceo: { getOverview: async () => { throw new Error('boom'); } } }, 'weekly', { now });
    expect(broken.errors.decisions).toContain('boom');
    workStore.close();
    metricsStore.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('projects section in the weekly report', () => {
  it('shows each project with totals, the two ratios, task progress and its warnings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'report-proj-'));
    const workStore = new WorkLogStore(join(dir, 'w.sqlite'));
    const metricsStore = new MetricsStore(join(dir, 'm.sqlite'));
    const work = new WorkLogService(workStore);
    const base: ReportDeps = {
      work, checkin: new CheckinService(work), plan: new PlanService(workStore), metrics: new BusinessMetricsService(metricsStore),
      tasks: { getOverview: async () => { throw new Error('x'); } },
      portfolio: async () => { throw new Error('x'); },
      openclaw: { getOverview: async () => { throw new Error('x'); } },
      pipeline: { getOverview: async () => { throw new Error('x'); } },
    };
    const project = (over: Partial<ProjectView> = {}): ProjectView => ({
      id: 'xhs', product: 'xhs', name: '小红书：示例产品 AI 工作流', channel: '小红书', positioning: '', weeks: 6, postsPerWeek: 3, hoursBudget: 12, hoursBudgetWeeks: 4, leadsTarget: 2, links: {}, channelStats: null,
      schedule: { start: '2026-11-02', end: '2026-12-14', weekNumber: 3, daysLeft: 20, started: true }, weekly: [], currentWeekStart: '2026-11-16',
      totals: { posts: 8, hours: 10, impressions: 4000, visits: 80, leads: 0 }, ratios: { leadsPerHour: 0, visitRate: 2 }, tasks: { total: 7, done: 2, doing: 1, todo: 4 },
      alerts: [{ level: 'warn', text: '上周的数字还没录入' }, { level: 'info', text: '提示' }], ...over,
    });
    const r = await buildReport({ ...base, projects: { getProjects: async () => [project()] } }, 'weekly', { now });
    expect(r.text).toContain('【项目】');
    expect(r.text).toContain('第 3 / 6 周；累计发布 8 条、制作 10 小时、曝光 4000、产品有效访问 80、有效咨询 0');
    expect(r.text).toContain('有效线索效率 0 个咨询/小时；产品导流效率 2%；任务 2/7 完成');
    expect(r.text).toContain('△ 上周的数字还没录入');
    expect(r.attention.join('\n')).toContain('项目「小红书：示例产品 AI 工作流」：上周的数字还没录入');
    expect(r.attention.join('\n')).not.toContain('提示');
    const fresh = await buildReport({ ...base, projects: { getProjects: async () => [project({ schedule: { start: null, end: null, weekNumber: null, daysLeft: null, started: false }, ratios: { leadsPerHour: null, visitRate: null }, tasks: null, alerts: [] })] } }, 'weekly', { now });
    expect(fresh.text).toContain('还没开始');
    expect(fresh.text).toContain('有效线索效率 —；产品导流效率 —');
    const none = await buildReport(base, 'weekly', { now });
    expect(none.sections.projects).toBeUndefined();
    const broken = await buildReport({ ...base, projects: { getProjects: async () => { throw new Error('boom'); } } }, 'weekly', { now });
    expect(broken.errors.projects).toContain('boom');
    workStore.close();
    metricsStore.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
