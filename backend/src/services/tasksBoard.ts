import { redactText } from './redact';
import {
  classifyTask,
  fetchTasks,
  isAutoDraft,
  buildTaskStats,
  OPEN_STATUSES,
  type Hygiene,
  type PortfolioConfig,
  type ProductId,
  type TaskLite,
} from './productPortfolio';
import type { NotionConfig } from './notionPipeline';
import { getSettings } from '../db';
import { demoMode, demoTasks } from './demoData';
import { localDateKey } from './localDay';

/**
 * Read-only to-do view backed by the Notion task board.
 * "今日聚焦" is chosen by transparent rules (below), not by an AI, and never writes anything back.
 */

export type FocusSource = 'notion';

export interface FocusItem {
  id: string;
  source: FocusSource;
  title: string;
  reason: string;
  score: number;
  product: ProductId | null;
  due: string | null;
  url: string | null;
  list: string | null;
}

export interface TaskCard {
  id: string;
  name: string;
  status: string;
  priority: string | null;
  product: ProductId;
  due: string | null;
  sprints: string[];
  staleDays: number;
  url: string;
}

export interface TasksOverview {
  generatedAt: string;
  timeZone: string;
  today: string;
  notion: {
    configured: boolean;
    ok: boolean;
    error?: string;
    counts: Record<'doing' | 'review' | 'todo', number>;
    columns: Record<'doing' | 'review' | 'todo', TaskCard[]>;
    byProduct: Array<{ product: ProductId; open: number }>;
    hygiene: Hygiene | null;
  };
  focus: FocusItem[];
}

const DAY = 86_400_000;
const HIGH = new Set(['High', 'P1', 'P0']);
const FOCUS_LIMIT = 5;
const WEAK_LIMIT = 3;

function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / DAY);
}

export function scoreTask(t: TaskLite, now: number, todayKey: string): { score: number; reason: string; strong: boolean } | null {
  const staleDays = Math.floor((now - Date.parse(t.editedAt)) / DAY);
  if (t.due) {
    const dueKey = t.due.slice(0, 10);
    if (dueKey < todayKey) return { score: 100, reason: `Notion 截止已过 ${daysBetween(dueKey, todayKey)} 天`, strong: true };
    if (dueKey === todayKey) return { score: 92, reason: 'Notion 今天截止', strong: true };
  }
  if (t.priority && HIGH.has(t.priority)) return { score: 75, reason: `高优先级（${t.priority}）· ${t.status}`, strong: true };
  if (t.status === 'Doing') {
    const recency = staleDays <= 3 ? 6 : staleDays <= 7 ? 3 : staleDays > 14 ? -10 : 0;
    return { score: 60 + recency, reason: staleDays > 14 ? `正在做 · 已 ${staleDays} 天没更新` : `正在做 · ${staleDays <= 0 ? '今天' : `${staleDays} 天前`}更新`, strong: false };
  }
  if (t.status === 'Review') return { score: 55, reason: '等你验收', strong: false };
  return null;
}

export function buildFocus(
  tasks: TaskLite[],
  now = Date.now(),
  timeZone = 'UTC',
): FocusItem[] {
  const todayKey = localDateKey(new Date(now), timeZone) ?? new Date(now).toISOString().slice(0, 10);
  const items: Array<FocusItem & { strong: boolean }> = [];
  for (const t of tasks) {
    if (isAutoDraft(t) || !(OPEN_STATUSES as readonly string[]).includes(t.status)) continue;
    const s = scoreTask(t, now, todayKey);
    if (!s) continue;
    items.push({ id: `n:${t.id}`, source: 'notion', title: redactText(t.name, 90), reason: s.reason, score: s.score, product: classifyTask(t), due: t.due, url: t.url, list: null, strong: s.strong });
  }
  items.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  const out: FocusItem[] = [];
  let weak = 0;
  for (const it of items) {
    if (out.length >= FOCUS_LIMIT) break;
    if (!it.strong) {
      if (weak >= WEAK_LIMIT) continue;
      weak += 1;
    }
    const { strong: _s, ...rest } = it;
    out.push(rest);
  }
  return out;
}

export function buildColumns(tasks: TaskLite[], now = Date.now()): TasksOverview['notion']['columns'] {
  const real = tasks.filter((t) => !isAutoDraft(t));
  const card = (t: TaskLite): TaskCard => ({
    id: t.id,
    name: redactText(t.name, 100),
    status: t.status,
    priority: t.priority,
    product: classifyTask(t),
    due: t.due,
    sprints: t.sprints,
    staleDays: Math.floor((now - Date.parse(t.editedAt)) / DAY),
    url: t.url,
  });
  const rank = (c: TaskCard) => (c.priority && HIGH.has(c.priority) ? 0 : 1);
  const sorter = (a: TaskCard, b: TaskCard) => rank(a) - rank(b) || (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0) || a.staleDays - b.staleDays;
  const pick = (statuses: string[]) => real.filter((t) => statuses.includes(t.status)).map(card).sort(sorter);
  return { doing: pick(['Doing']), review: pick(['Review']), todo: pick(['TO DO', 'Grooming']) };
}

export class TasksService {
  private cache: { at: number; tasks: TaskLite[] } | null = null;

  constructor(
    private readonly notion: NotionConfig,
    private readonly portfolio: Pick<PortfolioConfig, 'taskDataSourceId' | 'staleDoingDays'>,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly cacheMs = 120_000,
  ) {}

  private async loadTasks(force: boolean, now: number): Promise<{ ok: boolean; error?: string; tasks: TaskLite[] }> {
    if (!this.notion.token || !this.portfolio.taskDataSourceId) return { ok: false, error: '未配置 NOTION_API_KEY / NOTION_TASK_DATA_SOURCE_ID（在 backend/.env.local 中设置）', tasks: [] };
    if (!force && this.cache && now - this.cache.at < this.cacheMs) return { ok: true, tasks: this.cache.tasks };
    try {
      const tasks = await fetchTasks(this.notion, this.portfolio.taskDataSourceId, this.fetchImpl);
      this.cache = { at: now, tasks };
      return { ok: true, tasks };
    } catch (e) {
      if (this.cache) return { ok: true, error: `刷新失败，显示缓存：${redactText((e as Error).message, 60)}`, tasks: this.cache.tasks };
      return { ok: false, error: redactText(`读取 Notion 任务看板失败：${(e as Error).message}`, 120), tasks: [] };
    }
  }

  async getOverview(force = false, now = Date.now()): Promise<TasksOverview> {
    const notion = demoMode() ? { ok: true, tasks: demoTasks(now) } : await this.loadTasks(force, now);
    const stats = notion.ok ? buildTaskStats(notion.tasks, { now, staleDoingDays: this.portfolio.staleDoingDays }) : null;
    const columns = buildColumns(notion.tasks, now);
    const timeZone = String(getSettings().timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    const today = localDateKey(new Date(now), timeZone) ?? new Date(now).toISOString().slice(0, 10);
    return {
      generatedAt: new Date(now).toISOString(),
      timeZone,
      today,
      notion: {
        configured: demoMode() || Boolean(this.notion.token && this.portfolio.taskDataSourceId),
        ok: notion.ok,
        error: notion.error,
        counts: { doing: columns.doing.length, review: columns.review.length, todo: columns.todo.length },
        columns,
        byProduct: (stats?.products ?? []).filter((p) => p.open > 0).map((p) => ({ product: p.product, open: p.open })),
        hygiene: stats?.hygiene ?? null,
      },
      focus: buildFocus(notion.tasks, now, timeZone),
    };
  }
}
