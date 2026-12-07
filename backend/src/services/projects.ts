import { existsSync, readFileSync } from 'node:fs';
import type { WorkLogStore } from './workLog';

/**
 * 项目（比如“小红书推广 Notion + OpenClaw 的 AI 工作流”）：每周录入 5 个数字，算出两个比率，
 * 对照止损线给出提醒。项目的定义放在 data/projects.json；每周的数字存在工作台自己的 SQLite 里。
 */

export interface ProjectDef {
  id: string;
  /** 属于哪条产品线（产品管理页里显示在哪个产品下） */
  product: string | null;
  name: string;
  channel: string;
  positioning: string;
  /** 开始日期（YYYY-MM-DD）；不填就从第一周录入的那一周算起 */
  startDate: string | null;
  weeks: number;
  postsPerWeek: number;
  hoursBudget: number;
  hoursBudgetWeeks: number;
  /** 满 hoursBudgetWeeks 周时至少要有多少个有效咨询；不填就只检查是不是 0 */
  leadsTarget: number | null;
  epicPageId: string | null;
  links: { project?: string; epic?: string; decision?: string };
}

export interface WeeklyRow {
  weekStart: string;
  posts: number;
  hours: number;
  impressions: number;
  visits: number;
  leads: number;
  note: string | null;
}

export type AlertLevel = 'info' | 'warn' | 'bad';

export interface ProjectAlert {
  level: AlertLevel;
  text: string;
}

export interface ProjectTasks {
  total: number;
  done: number;
  doing: number;
  todo: number;
}

/** 渠道后台自动采集到的近 7 日数据（比如小红书创作中心首页），没有采集过就是 null */
export interface ChannelStats {
  source: string;
  /** 采集日期 */
  date: string;
  /** 统计周期说明，例如“统计周期 10-27 至 11-02，数据更新于 2026-11-03 17:00” */
  period: string | null;
  followers: number | null;
  impressions: number | null;
  views: number | null;
  ctrPct: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
  netFollowers: number | null;
  profileVisits: number | null;
}

export interface ProjectView {
  id: string;
  product: string | null;
  name: string;
  channel: string;
  positioning: string;
  weeks: number;
  postsPerWeek: number;
  hoursBudget: number;
  hoursBudgetWeeks: number;
  leadsTarget: number | null;
  links: ProjectDef['links'];
  schedule: { start: string | null; end: string | null; weekNumber: number | null; daysLeft: number | null; started: boolean };
  weekly: WeeklyRow[];
  totals: { posts: number; hours: number; impressions: number; visits: number; leads: number };
  ratios: { leadsPerHour: number | null; visitRate: number | null };
  currentWeekStart: string;
  tasks: ProjectTasks | null;
  channelStats: ChannelStats | null;
  alerts: ProjectAlert[];
}

export class ProjectError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

const DAY = 86_400_000;
const FIELDS = ['posts', 'hours', 'impressions', 'visits', 'leads'] as const;
type Field = (typeof FIELDS)[number];

// ---------------------------------------------------------------- pure helpers

export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function parseDay(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

export function addDays(key: string, n: number): string {
  return dayKey(new Date(parseDay(key).getTime() + n * DAY));
}

/** 这一天所在那一周的周一（YYYY-MM-DD） */
export function weekStartOf(key: string): string {
  const d = parseDay(key);
  const dow = (d.getDay() + 6) % 7;
  return addDays(key, -dow);
}

function daysBetween(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / DAY);
}

export function validDay(key: unknown): key is string {
  return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && !Number.isNaN(Date.parse(key));
}

export function computeTotals(rows: WeeklyRow[]): ProjectView['totals'] {
  const t = { posts: 0, hours: 0, impressions: 0, visits: 0, leads: 0 };
  for (const r of rows) for (const f of FIELDS) t[f] += r[f];
  t.hours = Math.round(t.hours * 100) / 100;
  return t;
}

export function computeRatios(t: ProjectView['totals']): ProjectView['ratios'] {
  return {
    leadsPerHour: t.hours > 0 ? Math.round((t.leads / t.hours) * 100) / 100 : null,
    visitRate: t.impressions > 0 ? Math.round((t.visits / t.impressions) * 10_000) / 100 : null,
  };
}

export function computeProject(def: ProjectDef, rows: WeeklyRow[], tasks: ProjectTasks | null, now: Date, channelStats: ChannelStats | null = null): ProjectView {
  const today = dayKey(now);
  const currentWeekStart = weekStartOf(today);
  const sorted = [...rows].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  const startRaw = def.startDate ?? sorted[0]?.weekStart ?? null;
  const start = startRaw ? weekStartOf(startRaw) : null;
  const end = start ? addDays(start, def.weeks * 7) : null;
  const started = !!start && today >= start;
  const weekNumber = start && started ? Math.floor(daysBetween(start, today) / 7) + 1 : null;
  const daysLeft = end ? Math.max(0, daysBetween(today, end)) : null;
  const totals = computeTotals(sorted);
  const ratios = computeRatios(totals);
  const alerts: ProjectAlert[] = [];

  if (!start) {
    alerts.push({ level: 'info', text: '还没有开始：录入第一周的数字后，计划周期从那一周开始算（也可以在 data/projects.json 里写 startDate）' });
  } else if (!started) {
    alerts.push({ level: 'info', text: `计划从 ${start} 开始` });
  } else {
    const last = addDays(currentWeekStart, -7);
    if (weekNumber! > 1 && last >= start && !sorted.some((r) => r.weekStart === last)) alerts.push({ level: 'warn', text: `上周（${last} 那一周）的数字还没录入` });
    const lastRow = sorted.find((r) => r.weekStart === last);
    if (lastRow && lastRow.posts < def.postsPerWeek) alerts.push({ level: 'warn', text: `上周只发了 ${lastRow.posts} 条，计划每周 ${def.postsPerWeek} 条` });
    const budgetEnd = addDays(start, def.hoursBudgetWeeks * 7);
    const budgetHours = computeTotals(sorted.filter((r) => r.weekStart < budgetEnd)).hours;
    if (budgetHours > def.hoursBudget) alerts.push({ level: 'bad', text: `前 ${def.hoursBudgetWeeks} 周已投入 ${budgetHours} 小时，超过止损线 ${def.hoursBudget} 小时：按计划应该停` });
    else if (budgetHours >= def.hoursBudget * 0.8) alerts.push({ level: 'warn', text: `前 ${def.hoursBudgetWeeks} 周已投入 ${budgetHours} 小时，接近止损线 ${def.hoursBudget} 小时` });
    if (weekNumber! > def.hoursBudgetWeeks) {
      if (totals.leads === 0) alerts.push({ level: 'bad', text: `已过 ${def.hoursBudgetWeeks} 周，有效咨询还是 0：问题在定位和渠道，先改定位，不要加投入` });
      else if (def.leadsTarget != null && totals.leads < def.leadsTarget) alerts.push({ level: 'warn', text: `已过 ${def.hoursBudgetWeeks} 周，有效咨询 ${totals.leads} 个，低于目标 ${def.leadsTarget} 个：先改定位再跑，不要加投入` });
    }
    if (weekNumber! > def.weeks) alerts.push({ level: 'bad', text: `计划周期（${def.weeks} 周）已结束：该复盘了，按两个比率判断这个渠道，结论写进决策库` });
    else if (weekNumber === def.weeks) alerts.push({ level: 'info', text: '这是最后一周：下周按两个比率做复盘' });
    if (!sorted.some((r) => r.weekStart === currentWeekStart) && now.getDay() === 0) alerts.push({ level: 'info', text: '今天是周日：录入本周的 5 个数字' });
  }
  return {
    id: def.id, product: def.product, name: def.name, channel: def.channel, positioning: def.positioning, weeks: def.weeks, postsPerWeek: def.postsPerWeek, hoursBudget: def.hoursBudget, hoursBudgetWeeks: def.hoursBudgetWeeks, leadsTarget: def.leadsTarget, links: def.links,
    schedule: { start, end, weekNumber, daysLeft, started },
    weekly: [...sorted].reverse(), totals, ratios, currentWeekStart, tasks, channelStats, alerts,
  };
}

export function loadProjectDefs(path: string): ProjectDef[] {
  try {
    if (!existsSync(path)) return [];
    const j = JSON.parse(readFileSync(path, 'utf8')) as { projects?: Array<Partial<ProjectDef>> };
    return (j.projects ?? [])
      .filter((p): p is Partial<ProjectDef> & { id: string; name: string } => typeof p.id === 'string' && typeof p.name === 'string')
      .map((p) => ({
        id: p.id, product: typeof p.product === 'string' ? p.product : null, name: p.name, channel: p.channel ?? '', positioning: p.positioning ?? '', startDate: validDay(p.startDate) ? p.startDate : null,
        weeks: Number(p.weeks) > 0 ? Number(p.weeks) : 6, postsPerWeek: Number(p.postsPerWeek) > 0 ? Number(p.postsPerWeek) : 3,
        hoursBudget: Number(p.hoursBudget) > 0 ? Number(p.hoursBudget) : 12, hoursBudgetWeeks: Number(p.hoursBudgetWeeks) > 0 ? Number(p.hoursBudgetWeeks) : 4,
        leadsTarget: Number(p.leadsTarget) > 0 ? Number(p.leadsTarget) : null,
        epicPageId: p.epicPageId ?? null, links: p.links ?? {},
      }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- store + service

export class ProjectsStore {
  constructor(private readonly store: WorkLogStore) {
    store.database.exec(`CREATE TABLE IF NOT EXISTS project_weekly (
      project_id TEXT NOT NULL, week_start TEXT NOT NULL,
      posts INTEGER NOT NULL DEFAULT 0, hours REAL NOT NULL DEFAULT 0, impressions INTEGER NOT NULL DEFAULT 0, visits INTEGER NOT NULL DEFAULT 0, leads INTEGER NOT NULL DEFAULT 0,
      note TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (project_id, week_start))`);
  }

  rows(projectId: string): WeeklyRow[] {
    return this.store.database
      .prepare('SELECT week_start AS weekStart, posts, hours, impressions, visits, leads, note FROM project_weekly WHERE project_id = ? ORDER BY week_start')
      .all(projectId) as WeeklyRow[];
  }

  upsert(projectId: string, row: WeeklyRow): void {
    this.store.database
      .prepare(`INSERT INTO project_weekly (project_id, week_start, posts, hours, impressions, visits, leads, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, week_start) DO UPDATE SET posts = excluded.posts, hours = excluded.hours, impressions = excluded.impressions, visits = excluded.visits, leads = excluded.leads, note = excluded.note, updated_at = excluded.updated_at`)
      .run(projectId, row.weekStart, row.posts, row.hours, row.impressions, row.visits, row.leads, row.note, new Date().toISOString());
  }
}

export type TasksProvider = (epicPageId: string) => Promise<ProjectTasks | null>;
export type ChannelStatsProvider = (channel: string) => ChannelStats | null;

type Latest = { date: string; value: number; note: string | null } | undefined;

/** 把自动采集的 xhs_* 指标拼成渠道数据；一个都没有就返回 null */
export function xhsChannelStats(latest: (metric: string) => Latest): ChannelStats | null {
  const imp = latest('xhs_impressions_7d');
  const v = (m: string) => latest(m)?.value ?? null;
  if (!imp && v('xhs_followers') == null) return null;
  const first = imp ?? latest('xhs_followers')!;
  return {
    source: '小红书创作中心', date: first.date, period: imp?.note ?? null, followers: v('xhs_followers'), impressions: imp?.value ?? null, views: v('xhs_views_7d'), ctrPct: v('xhs_ctr_7d'),
    likes: v('xhs_likes_7d'), collects: v('xhs_collects_7d'), comments: v('xhs_comments_7d'), shares: v('xhs_shares_7d'), netFollowers: v('xhs_net_followers_7d'), profileVisits: v('xhs_profile_visits_7d'),
  };
}

export class ProjectsService {
  constructor(
    private readonly defs: ProjectDef[],
    private readonly store: ProjectsStore,
    private readonly tasks: TasksProvider = async () => null,
    private readonly channelStats: ChannelStatsProvider = () => null,
  ) {}

  async getProjects(now = new Date()): Promise<ProjectView[]> {
    return Promise.all(
      this.defs.map(async (def) => {
        let tasks: ProjectTasks | null = null;
        if (def.epicPageId) tasks = await this.tasks(def.epicPageId).catch(() => null);
        return computeProject(def, this.store.rows(def.id), tasks, now, this.channelStats(def.channel));
      }),
    );
  }

  /** 录入或修改某一周的数字；没填的字段保持原值（新的一周默认 0）。 */
  async recordWeekly(projectId: string, input: Record<string, unknown>, now = new Date()): Promise<ProjectView> {
    const def = this.defs.find((d) => d.id === projectId);
    if (!def) throw new ProjectError('NOT_FOUND', '没有这个项目');
    const date = input.date === undefined || input.date === '' ? dayKey(now) : input.date;
    if (!validDay(date)) throw new ProjectError('BAD_DATE', '日期必须是 YYYY-MM-DD');
    const weekStart = weekStartOf(date);
    if (weekStart > weekStartOf(dayKey(now))) throw new ProjectError('FUTURE_WEEK', '不能录入还没到的那一周');
    const given = FIELDS.filter((f) => input[f] !== undefined && input[f] !== '' && input[f] !== null);
    if (!given.length) throw new ProjectError('EMPTY', '至少要填一个数字');
    const existing = this.store.rows(projectId).find((r) => r.weekStart === weekStart);
    const row: WeeklyRow = existing ? { ...existing } : { weekStart, posts: 0, hours: 0, impressions: 0, visits: 0, leads: 0, note: null };
    for (const f of given as Field[]) {
      const v = Number(input[f]);
      const max = f === 'hours' ? 80 : 10_000_000;
      if (!Number.isFinite(v) || v < 0 || v > max) throw new ProjectError('BAD_NUMBER', `${LABEL[f]} 必须是 0 到 ${max} 之间的数字`);
      row[f] = f === 'hours' ? Math.round(v * 100) / 100 : Math.round(v);
    }
    if (typeof input.note === 'string') row.note = input.note.trim().slice(0, 300) || null;
    this.store.upsert(projectId, row);
    return (await this.getProjects(now)).find((p) => p.id === projectId)!;
  }
}

export const LABEL: Record<Field, string> = { posts: '发布条数', hours: '制作工时', impressions: '曝光', visits: '产品有效访问', leads: '有效咨询' };
