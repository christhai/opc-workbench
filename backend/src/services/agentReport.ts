import type { BusinessMetricsService, MetricView } from './businessMetrics';
import type { CheckinService } from './checkin';
import type { OpenclawConsoleService } from '../plugins/openclaw/openclawConsole';
import type { NotionPipelineService } from './notionPipeline';
import type { IncomeOverview } from './incomeReport';
import type { CeoOverview } from './ceoHub';
import type { ProjectView } from './projects';
import type { PortfolioOverview } from './productPortfolio';
import type { TasksService } from './tasksBoard';
import { PLAN_KEYS, type PlanService, type WeeklyPlan } from './weeklyPlanStore';
import { localDateKey, weekStartKey, type WorkEntry, type WorkLine, type WorkLogService } from './workLog';

/**
 * Compact, read-only reports for OpenClaw ("how is this week going", "what should I do today").
 * Only aggregates are returned: no member names, e-mails, order details or tokens. Each section fails on its own
 * (reported in `errors`) so a broken data source never blocks the rest of the report.
 */

export type ReportType = 'daily' | 'weekly' | 'todo' | 'business';
export const REPORT_TYPES: ReportType[] = ['daily', 'weekly', 'todo', 'business'];

const DAY = 86_400_000;
const SECTION_TIMEOUT_MS = 20_000;

export interface ReportDeps {
  work: WorkLogService;
  checkin: CheckinService;
  plan: PlanService;
  metrics: BusinessMetricsService;
  tasks: Pick<TasksService, 'getOverview'>;
  portfolio: (force?: boolean) => Promise<PortfolioOverview>;
  /** OpenClaw 插件的控制台；插件未启用时没有“自动化”这一段 */
  openclaw?: Pick<OpenclawConsoleService, 'getOverview'>;
  pipeline: Pick<NotionPipelineService, 'getOverview'>;
  /** 经营收入（私域社群 / 公众号）；不传就没有“收入”这一段 */
  income?: { getOverview(opts?: { refresh?: boolean; auto?: boolean }): Promise<IncomeOverview> };
  /** Notion 决策库 / OKR / 营销实验；不传就没有“决策与复盘”这一段 */
  ceo?: { getOverview(): Promise<CeoOverview> };
  /** 项目（如小红书 AI 工作流）的每周数字和提醒 */
  projects?: { getProjects(): Promise<ProjectView[]> };
}

type Bucket = keyof WeeklyPlan | 'unplanned';

const BUCKET_OF: Record<WorkLine, Bucket> = { content: 'content', xhs: 'xhs', demo: 'demo', infra: 'reserve', agent: 'agent', other: 'unplanned' };
const BUCKET_LABEL: Record<Bucket, string> = {
  content: '公众号业务（含私域社群）',
  xhs: '小红书业务',
  demo: '示例产品',
  reserve: '自动化与工具',
  agent: 'AI 学习与实践',
  unplanned: '计划外 / 其他',
};
const LINE_LABEL: Record<string, string> = { content: '公众号 + 私域社群', xhs: '小红书', demo: '示例产品' };

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export interface WorkSection {
  today: string;
  weekStart: string;
  dayHours: number;
  dayEntries: Array<{ line: string; type: string; hours: number; note: string; source: string }>;
  weekHours: number;
  lastWeekHours: number;
  planHours: number;
  daysLogged: number;
  buckets: Array<{ bucket: Bucket; label: string; planned: number; actual: number; pct: number | null }>;
}

export function workSection(work: WorkLogService, planService: PlanService, now: number): WorkSection {
  const today = localDateKey(now);
  const start = weekStartKey(today);
  const end = localDateKey(Date.parse(`${start}T12:00:00`) + 6 * DAY);
  const lastStart = localDateKey(Date.parse(`${start}T12:00:00`) - 7 * DAY);
  const entries: WorkEntry[] = work.overview(60, now).entries;
  const week = entries.filter((e) => e.date >= start && e.date <= end);
  const sum = (list: WorkEntry[]) => round(list.reduce((a, e) => a + e.hours, 0));
  const plan = planService.get().plan;
  const buckets = (['content', 'xhs', 'demo', 'reserve', 'agent', 'unplanned'] as Bucket[])
    .map((bucket) => {
      const actual = sum(week.filter((e) => BUCKET_OF[e.line] === bucket));
      const planned = bucket === 'unplanned' ? 0 : plan[bucket];
      return { bucket, label: BUCKET_LABEL[bucket], planned, actual, pct: planned > 0 ? Math.round((actual / planned) * 100) : null };
    })
    .filter((b) => b.bucket !== 'unplanned' || b.actual > 0);
  return {
    today,
    weekStart: start,
    dayHours: sum(entries.filter((e) => e.date === today)),
    dayEntries: entries.filter((e) => e.date === today).map((e) => ({ line: e.line, type: e.type, hours: e.hours, note: e.note, source: e.source ?? 'ui' })),
    weekHours: sum(week),
    lastWeekHours: sum(entries.filter((e) => e.date >= lastStart && e.date < start)),
    planHours: round(PLAN_KEYS.reduce((a, k) => a + plan[k], 0)),
    daysLogged: new Set(week.map((e) => e.date)).size,
    buckets,
  };
}

export interface MetricRow {
  id: string;
  label: string;
  unit: string;
  value: number;
  asOf: string;
  ageDays: number | null;
  stale: boolean;
  changeSincePrev: number | null;
  weekChange: number | null;
  higherIsBetter: boolean;
}

export function metricsSection(metrics: BusinessMetricsService, now: number) {
  const o = metrics.overview(now);
  const rowOf = (m: MetricView): MetricRow | null => {
    if (!m.latest) return null;
    const latestMs = Date.parse(`${m.latest.date}T00:00:00Z`);
    const base = [...m.series].reverse().find((p) => Date.parse(`${p.date}T00:00:00Z`) <= latestMs - 7 * DAY);
    return {
      id: m.id,
      label: m.label,
      unit: m.unit,
      value: m.latest.value,
      asOf: m.latest.date,
      ageDays: m.ageDays,
      stale: m.stale,
      changeSincePrev: m.delta,
      weekChange: base ? round(m.latest.value - base.value) : null,
      higherIsBetter: m.higherIsBetter,
    };
  };
  const lines: Record<string, MetricRow[]> = {};
  for (const m of o.metrics) {
    const r = rowOf(m);
    if (r) (lines[m.line] ??= []).push(r);
  }
  const sourceName: Record<string, string> = { zsxq: '私域社群', wechat: '公众号', xhs: '小红书' };
  const dataIssues = Object.entries(o.collect)
    .filter(([, c]) => c.lastError)
    .map(([k, c]) => `${sourceName[k] ?? k}：${c.lastError}`);
  const missingManual = o.metrics.filter((m) => m.source === 'manual' && m.stale).map((m) => m.label);
  return { lines: Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, { label: LINE_LABEL[k] ?? k, metrics: v }])), dataIssues, staleManual: missingManual };
}

export function actionsSection(p: PortfolioOverview) {
  return {
    actions: p.actions.slice(0, 6).map((a) => ({ severity: a.severity, product: a.product, title: a.title, why: a.why })),
    sites: p.sites.map((s) => ({ name: s.name, reachable: s.reachable, ms: s.ms, sitemapUrls: s.sitemapUrls, prerendered: s.prerendered })),
    repos: p.repos.filter((r) => r.exists).map((r) => ({ name: r.name, unpushed: r.unpushed, commits7d: r.commits7d, dirtyFiles: r.dirtyFiles })),
  };
}

export async function todoSection(tasks: Pick<TasksService, 'getOverview'>) {
  const t = await tasks.getOverview();
  const cards = (list: typeof t.notion.columns.doing) => list.slice(0, 5).map((c) => ({ name: c.name, product: c.product, priority: c.priority, due: c.due, staleDays: c.staleDays }));
  return {
    today: t.today,
    focus: t.focus.map((f) => ({ title: f.title, reason: f.reason, source: f.source, product: f.product, due: f.due, list: f.list })),
    notion: t.notion.ok
      ? {
          ok: true as const,
          counts: t.notion.counts,
          doing: cards(t.notion.columns.doing),
          review: cards(t.notion.columns.review),
          hygiene: t.notion.hygiene ? { doingOpen: t.notion.counts.doing, withoutPriorityPct: t.notion.hygiene.withoutPriorityPct, withoutDuePct: t.notion.hygiene.withoutDuePct } : null,
        }
      : { ok: false as const, message: t.notion.error ?? 'Notion 看板未接入' },
  };
}

export async function openclawSection(openclaw: Pick<OpenclawConsoleService, 'getOverview'>) {
  const o = await openclaw.getOverview(14);
  const worst = o.jobs
    .filter((j) => j.enabled && j.runs >= 3 && j.successRate != null && j.successRate < 0.9)
    .sort((a, b) => (a.successRate as number) - (b.successRate as number))
    .slice(0, 3)
    .map((j) => ({ name: j.name, successRate: Math.round((j.successRate as number) * 100), failed: j.failed, runs: j.runs }));
  return {
    agents: o.agents.map((a) => ({ id: a.id, successRate7d: a.successRate7d == null ? null : Math.round(a.successRate7d * 100), runs7d: a.runs7d, failed7d: a.failed7d })),
    worstJobs: worst,
    failureReasons: o.failureReasons.slice(0, 3),
    logins: o.loginCheck ? o.loginCheck.results.map((r) => ({ name: r.name, state: r.state })) : null,
    backup: o.backup ? { ok: o.backup.ok, ageHours: o.backup.ageHours } : null,
  };
}

export async function pipelineSection(pipeline: Pick<NotionPipelineService, 'getOverview'>) {
  const p = await pipeline.getOverview();
  if (!p.source.ok) return { ok: false as const, message: p.source.error ?? 'Notion 内容库未接入' };
  return {
    ok: true as const,
    draftBacklog: p.totals.draftBacklog,
    staleDrafts: p.totals.staleDrafts,
    publishedRate: p.totals.publishedRate,
    reviewCount: p.review.length,
    review: p.review.slice(0, 5).map((r) => ({ title: r.title, category: r.category, ageDays: r.ageDays })),
  };
}

export async function incomeSection(income: NonNullable<ReportDeps['income']>) {
  const o = await income.getOverview();
  const t = o.totals;
  const yoyPct = t.lastYearSamePeriod > 0 ? Math.round(((t.thisYear - t.lastYearSamePeriod) / t.lastYearSamePeriod) * 100) : null;
  return {
    hasData: o.hasData,
    thisMonth: t.thisMonth,
    lastMonth: t.lastMonth,
    momPct: t.momPct,
    thisYear: t.thisYear,
    lastYearSamePeriod: t.lastYearSamePeriod,
    yoyPct,
    lastYear: t.lastYear,
    total: t.total,
    channels: o.channels.map((c) => ({ label: c.label, thisMonth: c.thisMonth, thisYear: c.thisYear, lastYearSamePeriod: c.lastYearSamePeriod, total: c.total, error: c.error })),
    insights: o.insights,
  };
}

export async function decisionsSection(ceo: NonNullable<ReportDeps['ceo']>) {
  const o = await ceo.getOverview();
  if (!o.configured || !o.decisions.ok) return { configured: o.configured, error: o.decisions.error, due: [], soon: [], stale: [], experimentsOverdue: [], newNotes: 0 };
  const pick = (d: { title: string; reviewDate: string | null; daysToReview: number | null; status: string | null }) => ({ title: d.title, reviewDate: d.reviewDate, daysToReview: d.daysToReview, status: d.status });
  return {
    configured: true,
    error: null as string | null,
    due: o.decisions.items.filter((d) => d.review === 'overdue').map(pick),
    soon: o.decisions.items.filter((d) => d.review === 'soon').map(pick),
    stale: o.decisions.items.filter((d) => d.status === '讨论中' && (d.idleDays ?? 0) >= 14).map(pick),
    experimentsOverdue: o.experiments.items.filter((e) => e.overdue).map((e) => ({ title: e.title, end: e.end })),
    newNotes: o.totals.newNotes,
  };
}

export async function projectsSection(projects: NonNullable<ReportDeps['projects']>) {
  const list = await projects.getProjects();
  return list.map((p) => ({
    name: p.name,
    weekNumber: p.schedule.weekNumber,
    weeks: p.weeks,
    started: p.schedule.started,
    tasks: p.tasks,
    totals: p.totals,
    ratios: p.ratios,
    alerts: p.alerts,
  }));
}

export function checkinSection(checkin: CheckinService, now: number) {
  const c = checkin.overview(undefined, now);
  return { date: c.date, done: c.done, total: c.total, remaining: c.items.filter((i) => !i.checked).map((i) => i.label), fullStreak: c.fullStreak, recordedMinutes: c.recordedMinutes };
}

export interface Report {
  type: ReportType;
  generatedAt: string;
  today: string;
  weekStart: string;
  sections: Record<string, unknown>;
  attention: string[];
  errors: Record<string, string>;
  text: string;
}

async function guard<T>(name: string, errors: Record<string, string>, fn: () => T | Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('超时')), SECTION_TIMEOUT_MS);
      }),
    ]);
  } catch (e) {
    errors[name] = (e as Error).message?.slice(0, 120) || '读取失败';
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type Sections = {
  work: WorkSection | null;
  metrics: ReturnType<typeof metricsSection> | null;
  actions: ReturnType<typeof actionsSection> | null;
  todo: Awaited<ReturnType<typeof todoSection>> | null;
  openclaw: Awaited<ReturnType<typeof openclawSection>> | null;
  pipeline: Awaited<ReturnType<typeof pipelineSection>> | null;
  checkin: ReturnType<typeof checkinSection> | null;
  income: Awaited<ReturnType<typeof incomeSection>> | null;
  decisions: Awaited<ReturnType<typeof decisionsSection>> | null;
  projects: Awaited<ReturnType<typeof projectsSection>> | null;
};

export function computeAttention(type: ReportType, s: Sections): string[] {
  const out: string[] = [];
  if (s.todo?.notion.ok && s.todo.notion.counts.doing > 20) out.push(`Notion 看板在办任务已达 ${s.todo.notion.counts.doing} 条，注意收敛`);
  if (s.checkin && s.checkin.remaining.length > 0 && type !== 'business') out.push(`今天还有 ${s.checkin.remaining.length} 项打卡没做：${s.checkin.remaining.join('、')}`);
  for (const a of s.openclaw?.agents ?? []) if (a.successRate7d != null && a.successRate7d < 80) out.push(`自动化 ${a.id} 近 7 天成功率只有 ${a.successRate7d}%`);
  for (const b of s.work?.buckets ?? []) {
    if (b.pct != null && b.pct > 150) out.push(`「${b.label}」本周已用 ${b.actual}h，超出计划 ${b.planned}h 的 ${b.pct - 100}%`);
  }
  if (s.work && s.work.buckets.some((b) => b.bucket === 'unplanned' && b.actual > 0)) out.push('本周有计划外投入');
  for (const issue of s.metrics?.dataIssues ?? []) out.push(`数据采集问题：${issue}`);
  for (const c of s.income?.channels ?? []) if (c.error) out.push(`收入数据采集问题：${c.label}：${c.error}`);
  for (const p of s.projects ?? []) for (const a of p.alerts) if (a.level !== 'info') out.push(`项目「${p.name}」：${a.text}`);
  for (const d of s.decisions?.due ?? []) out.push(`决策到期要复盘：${d.title}（复盘日期 ${d.reviewDate}）`);
  for (const e of s.decisions?.experimentsOverdue ?? []) out.push(`营销实验已过期还没写结论：${e.title}（${e.end} 结束）`);
  if (s.pipeline?.ok && s.pipeline.staleDrafts >= 50) out.push(`内容草稿积压 ${s.pipeline.draftBacklog} 篇，其中 ${s.pipeline.staleDrafts} 篇超过 3 天没处理`);
  return [...new Set(out)].slice(0, 8);
}

export async function buildReport(deps: ReportDeps, type: ReportType, opts: { now?: number; force?: boolean } = {}): Promise<Report> {
  const now = opts.now ?? Date.now();
  const errors: Record<string, string> = {};
  const want = (...types: ReportType[]) => types.includes(type);
  const [work, metrics, actions, todo, openclaw, pipeline, checkin, income, decisions, projects] = await Promise.all([
    guard('work', errors, () => (want('daily', 'weekly') ? workSection(deps.work, deps.plan, now) : null)),
    guard('metrics', errors, () => (want('weekly', 'business') ? metricsSection(deps.metrics, now) : null)),
    guard('actions', errors, async () => (want('daily', 'weekly', 'business') ? actionsSection(await deps.portfolio(opts.force)) : null)),
    guard('todo', errors, async () => (want('daily', 'weekly', 'todo') ? await todoSection(deps.tasks) : null)),
    guard('openclaw', errors, async () => (want('weekly') && deps.openclaw ? await openclawSection(deps.openclaw) : null)),
    guard('pipeline', errors, async () => (want('weekly', 'todo') ? await pipelineSection(deps.pipeline) : null)),
    guard('checkin', errors, () => (want('daily', 'weekly', 'todo') ? checkinSection(deps.checkin, now) : null)),
    guard('income', errors, async () => (want('weekly', 'business') && deps.income ? await incomeSection(deps.income) : null)),
    guard('decisions', errors, async () => (want('weekly', 'todo') && deps.ceo ? await decisionsSection(deps.ceo) : null)),
    guard('projects', errors, async () => (want('weekly', 'todo') && deps.projects ? await projectsSection(deps.projects) : null)),
  ]);
  const sections: Sections = { work, metrics, actions, todo, openclaw, pipeline, checkin, income, decisions, projects };
  const today = localDateKey(now);
  const attention = computeAttention(type, sections);
  const report: Report = {
    type,
    generatedAt: new Date(now).toISOString(),
    today,
    weekStart: weekStartKey(today),
    sections: Object.fromEntries(Object.entries(sections).filter(([, v]) => v != null)),
    attention,
    errors,
    text: '',
  };
  report.text = renderReport(report, sections);
  return report;
}

// ---------------------------------------------------------------- plain-text rendering

const money = (n: number) => `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const num = (n: number) => n.toLocaleString('zh-CN');
const signed = (n: number | null, unit = '') => (n == null ? '' : n === 0 ? '持平' : `${n > 0 ? '+' : '−'}${Math.abs(round(n))}${unit}`);

function fmtMetric(m: MetricRow): string {
  const v = m.unit === '元' ? money(m.value) : m.unit === '%' ? `${m.value}%` : `${num(m.value)}${m.unit}`;
  const ch = m.weekChange != null ? `（近一周 ${signed(m.weekChange, m.unit === '元' ? '' : '')}）` : '';
  return `${m.label} ${v}${ch}${m.stale ? '（数据偏旧）' : ''}`;
}

function renderWork(w: WorkSection, withToday: boolean): string[] {
  const out = [`【工作量】本周（${w.weekStart} 起）已投入 ${w.weekHours}h / 计划 ${w.planHours}h，上周 ${w.lastWeekHours}h，有记录 ${w.daysLogged} 天`];
  for (const b of w.buckets) out.push(`  · ${b.label}：${b.actual}h${b.planned > 0 ? ` / ${b.planned}h（${b.pct}%）` : ''}`);
  if (withToday) {
    out.push(`  今天 ${w.dayHours}h${w.dayEntries.length ? '：' + w.dayEntries.map((e) => `${e.note || e.type} ${e.hours}h`).join('；') : '（还没有记录）'}`);
  }
  return out;
}

export function renderReport(r: Report, s: Sections): string {
  const title = { daily: '今日简报', weekly: '本周周报', todo: '待办清单', business: '经营数据简报' }[r.type];
  const lines: string[] = [`【${title}】${r.today}`];

  if ((r.type === 'daily' || r.type === 'todo') && s.todo) {
    lines.push('【今天该做什么】');
    if (s.todo.focus.length === 0) lines.push('  （没有特别需要聚焦的事项）');
    s.todo.focus.forEach((f, i) => lines.push(`  ${i + 1}. ${f.title} —— ${f.reason}（Notion）`));
    if (s.checkin) lines.push(`  每日打卡 ${s.checkin.done}/${s.checkin.total}${s.checkin.remaining.length ? '，还差：' + s.checkin.remaining.join('、') : '，已全部完成'}`);
  }
  if (r.type === 'todo' && s.todo) {
    if (s.todo.notion.ok) {
      const n = s.todo.notion;
      lines.push(`【Notion 看板】在办 ${n.counts.doing}、等你验收 ${n.counts.review}、待做 ${n.counts.todo}`);
      if (n.doing.length) lines.push('  在办：' + n.doing.map((c) => c.name).join('；'));
      if (n.review.length) lines.push('  等验收：' + n.review.map((c) => c.name).join('；'));
    }
    if (s.todo.notion.ok === false) lines.push('【Notion 看板】未接入，请在 backend/.env.local 配置 NOTION_API_KEY');
    if (s.pipeline?.ok) lines.push(`【内容】草稿积压 ${s.pipeline.draftBacklog} 篇，近 48 小时新稿 ${s.pipeline.reviewCount} 篇待审${s.pipeline.review.length ? '：' + s.pipeline.review.map((x) => x.title).join('；') : ''}`);
  }
  if (s.work && (r.type === 'daily' || r.type === 'weekly')) lines.push(...renderWork(s.work, true));

  if (s.metrics) {
    lines.push('【数据】');
    for (const line of Object.values(s.metrics.lines)) {
      lines.push(`  ${line.label}：${line.metrics.map(fmtMetric).join('；')}`);
    }
    if (s.metrics.staleManual.length) lines.push(`  需要手动更新：${s.metrics.staleManual.join('、')}`);
  }
  if (s.income && s.income.hasData) {
    const inc = s.income;
    const arrow = (p: number | null) => (p == null ? '' : p === 0 ? '，持平' : `，${p > 0 ? '▲' : '▼'}${Math.abs(p)}%`);
    lines.push('【收入】');
    lines.push(`  本月 ${money(inc.thisMonth)}（上月 ${money(inc.lastMonth)}${arrow(inc.momPct)}）`);
    lines.push(`  今年累计 ${money(inc.thisYear)}（去年同期 ${money(inc.lastYearSamePeriod)}${arrow(inc.yoyPct)}）；累计 ${money(inc.total)}`);
    lines.push('  · ' + inc.channels.map((c) => `${c.label} 本月 ${money(c.thisMonth)} / 今年 ${money(c.thisYear)}`).join('；'));
  }
  if (s.projects && s.projects.length) {
    lines.push('【项目】');
    for (const p of s.projects) {
      const where = !p.started ? '还没开始' : p.weekNumber && p.weekNumber > p.weeks ? '周期已结束' : `第 ${p.weekNumber} / ${p.weeks} 周`;
      const t = p.totals;
      const r = p.ratios;
      lines.push(`  ${p.name}：${where}；累计发布 ${t.posts} 条、制作 ${t.hours} 小时、曝光 ${t.impressions}、产品有效访问 ${t.visits}、有效咨询 ${t.leads}`);
      lines.push(`    有效线索效率 ${r.leadsPerHour == null ? '—' : `${r.leadsPerHour} 个咨询/小时`}；产品导流效率 ${r.visitRate == null ? '—' : `${r.visitRate}%`}${p.tasks ? `；任务 ${p.tasks.done}/${p.tasks.total} 完成` : ''}`);
      for (const a of p.alerts) lines.push(`    ${a.level === 'bad' ? '！' : a.level === 'warn' ? '△' : '·'} ${a.text}`);
    }
  }
  if (s.decisions && s.decisions.configured && (s.decisions.due.length || s.decisions.soon.length || s.decisions.stale.length || s.decisions.experimentsOverdue.length || s.decisions.newNotes)) {
    const dd = s.decisions;
    lines.push('【决策与复盘】');
    if (dd.due.length) lines.push(`  到期要复盘：${dd.due.map((d) => `${d.title}（${d.reviewDate}）`).join('；')}`);
    if (dd.soon.length) lines.push(`  7 天内要复盘：${dd.soon.map((d) => `${d.title}（${d.reviewDate}）`).join('；')}`);
    if (dd.stale.length) lines.push(`  讨论超过 14 天还没定：${dd.stale.map((d) => d.title).join('；')}`);
    if (dd.experimentsOverdue.length) lines.push(`  营销实验已过期未写结论：${dd.experimentsOverdue.map((e) => e.title).join('；')}`);
    if (dd.newNotes) lines.push(`  要点纪要里有 ${dd.newNotes} 条还没处理`);
  }
  if (r.type === 'weekly' && s.todo) {
    lines.push('【待办聚焦】');
    s.todo.focus.forEach((f, i) => lines.push(`  ${i + 1}. ${f.title} —— ${f.reason}`));
    if (s.checkin) lines.push(`  打卡：今天 ${s.checkin.done}/${s.checkin.total}，连续全部完成 ${s.checkin.fullStreak} 天`);
  }
  if (s.pipeline?.ok && r.type === 'weekly') {
    lines.push(`【内容】草稿积压 ${s.pipeline.draftBacklog} 篇（超过 3 天未处理 ${s.pipeline.staleDrafts} 篇）${s.pipeline.publishedRate != null ? `，已发布占比 ${Math.round(s.pipeline.publishedRate * 100)}%` : ''}`);
  }
  if (s.openclaw) {
    lines.push('【自动化】' + s.openclaw.agents.map((a) => `${a.id} 近7天成功率 ${a.successRate7d ?? '—'}%（${a.failed7d} 次失败/${a.runs7d} 次）`).join('；'));
    if (s.openclaw.worstJobs.length) lines.push('  最不稳定的任务：' + s.openclaw.worstJobs.map((j) => `${j.name} ${j.successRate}%`).join('；'));
  }
  if (s.actions && r.type !== 'todo') {
    if (s.actions.actions.length) {
      lines.push('【建议处理】');
      s.actions.actions.slice(0, r.type === 'daily' ? 3 : 5).forEach((a, i) => lines.push(`  ${i + 1}. [${{ high: '高', medium: '中', low: '低' }[a.severity] ?? a.severity}] ${a.title}`));
    }
    const unpushed = s.actions.repos.filter((x) => x.unpushed > 0);
    if (r.type === 'business' && unpushed.length) lines.push('  本地未推送提交：' + unpushed.map((x) => `${x.name} ${x.unpushed} 个`).join('；'));
  }
  if (r.attention.length) {
    lines.push('【需要注意】');
    r.attention.forEach((a) => lines.push(`  ! ${a}`));
  }
  const errs = Object.entries(r.errors);
  if (errs.length) lines.push(`（有 ${errs.length} 部分数据没读到：${errs.map(([k, v]) => `${k}（${v}）`).join('、')}）`);
  return lines.join('\n');
}

