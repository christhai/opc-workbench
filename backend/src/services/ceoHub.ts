import { existsSync, readFileSync } from 'node:fs';
import { demoCeoOverview, demoMode } from './demoData';

/**
 * OPC 经营规划页的数据：读 Notion「一人公司·决策」页面下的 决策库 / 目标与 OKR / 营销实验 / 要点纪要，
 * 并允许在页面上新增要点、改要点状态。除此之外不写任何东西。
 */

export interface CeoHubIds {
  hubPageId: string;
  decisionDs: string;
  okrDs: string;
  notesDs: string;
  experimentsDs: string;
  taskDs?: string;
}

export interface CeoHubConfig {
  token: string | null;
  version: string;
  ids: CeoHubIds | null;
}

export function defaultCeoHubConfig(idsPath: string, env: NodeJS.ProcessEnv = process.env): CeoHubConfig {
  let ids: CeoHubIds | null = null;
  try {
    if (existsSync(idsPath)) {
      const j = JSON.parse(readFileSync(idsPath, 'utf8')) as Partial<CeoHubIds>;
      if (j.hubPageId && j.decisionDs && j.okrDs && j.notesDs && j.experimentsDs) ids = j as CeoHubIds;
    }
  } catch {
    ids = null;
  }
  return { token: env.NOTION_API_KEY?.trim() || null, version: env.NOTION_VERSION || '2025-09-03', ids };
}

export const NOTE_TYPES = ['决定', '洞察', '待办', '风险', '想法', '引用'] as const;
export const NOTE_SOURCES = ['Telegram', 'AI 对话', '工作台', '手动'] as const;
export const NOTE_STATUSES = ['新', '已处理', '归档'] as const;
export const NOTE_TAGS = ['公众号', '小红书', '社群', '营销', '定价', '产品', '自动化', '目标', '经营'] as const;

export class CeoHubError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------- types

export type ReviewState = 'overdue' | 'soon' | 'ok' | null;

export interface CeoDecision {
  id: string;
  url: string | null;
  title: string;
  status: string | null;
  type: string | null;
  decisionDate: string | null;
  reviewDate: string | null;
  confidence: string | null;
  outcome: string | null;
  review: ReviewState;
  daysToReview: number | null;
  idleDays: number | null;
}

export interface CeoNote {
  id: string;
  url: string | null;
  text: string;
  type: string | null;
  source: string | null;
  date: string | null;
  status: string | null;
  tags: string[];
}

export interface CeoOkr {
  id: string;
  url: string | null;
  name: string;
  level: string | null;
  period: string | null;
  line: string | null;
  metric: string;
  start: number | null;
  target: number | null;
  current: number | null;
  progress: number | null;
  status: string | null;
  parent: string | null;
  isExample: boolean;
}

export interface CeoExperiment {
  id: string;
  url: string | null;
  title: string;
  channel: string | null;
  line: string | null;
  status: string | null;
  start: string | null;
  end: string | null;
  metric: string;
  baseline: number | null;
  target: number | null;
  result: number | null;
  conclusion: string | null;
  overdue: boolean;
}

export interface CeoSection<T> {
  ok: boolean;
  error: string | null;
  items: T[];
}

export interface CeoOverview {
  generatedAt: string;
  configured: boolean;
  hubUrl: string | null;
  decisions: CeoSection<CeoDecision>;
  okrs: CeoSection<CeoOkr>;
  experiments: CeoSection<CeoExperiment>;
  notes: CeoSection<CeoNote>;
  totals: { decisionsOpen: number; reviewDue: number; staleDiscussions: number; okrObjectives: number; experimentsRunning: number; newNotes: number };
}

// ---------------------------------------------------------------- pure helpers

type Props = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface RawPage {
  id: string;
  url?: string;
  last_edited_time?: string;
  properties: Props;
}

const select = (p: Props, k: string): string | null => p[k]?.select?.name ?? null;
const text = (p: Props, k: string): string => (p[k]?.rich_text ?? []).map((r: { plain_text?: string }) => r.plain_text ?? '').join('');
const title = (p: Props): string => Object.values(p).filter((v: any) => v?.type === 'title').map((v: any) => (v.title ?? []).map((r: { plain_text?: string }) => r.plain_text ?? '').join('')).join('');
const num = (p: Props, k: string): number | null => (typeof p[k]?.number === 'number' ? p[k].number : null);
const dateOf = (p: Props, k: string): { start: string | null; end: string | null } => ({ start: p[k]?.date?.start ?? null, end: p[k]?.date?.end ?? null });

export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function daysBetween(fromKey: string, toKey: string): number {
  const a = Date.parse(`${fromKey}T00:00:00Z`);
  const b = Date.parse(`${toKey}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

const OPEN = new Set(['已决定', '验证中']);

export function summarizeDecision(page: RawPage, now = new Date()): CeoDecision {
  const p = page.properties;
  const status = select(p, '状态');
  const reviewDate = dateOf(p, '复盘日期').start;
  const today = dayKey(now);
  const daysToReview = reviewDate ? daysBetween(today, reviewDate.slice(0, 10)) : null;
  let review: ReviewState = null;
  if (reviewDate && status && OPEN.has(status)) review = daysToReview! <= 0 ? 'overdue' : daysToReview! <= 7 ? 'soon' : 'ok';
  const idleDays = page.last_edited_time ? Math.max(0, Math.floor((now.getTime() - Date.parse(page.last_edited_time)) / 86_400_000)) : null;
  return {
    id: page.id,
    url: page.url ?? null,
    title: title(p),
    status,
    type: select(p, '类型'),
    decisionDate: dateOf(p, '决策日期').start,
    reviewDate,
    confidence: select(p, '置信度'),
    outcome: select(p, '结果'),
    review,
    daysToReview,
    idleDays,
  };
}

export function summarizeNote(page: RawPage): CeoNote {
  const p = page.properties;
  return {
    id: page.id,
    url: page.url ?? null,
    text: title(p),
    type: select(p, '类型'),
    source: select(p, '来源'),
    date: dateOf(p, '日期').start,
    status: select(p, '状态'),
    tags: (p['标签']?.multi_select ?? []).map((o: { name: string }) => o.name),
  };
}

export function summarizeOkr(page: RawPage): CeoOkr {
  const p = page.properties;
  const start = num(p, '起始值');
  const target = num(p, '目标值');
  const current = num(p, '当前值');
  let progress: number | null = typeof p['完成度 %']?.formula?.number === 'number' ? p['完成度 %'].formula.number : null;
  if (progress == null && start != null && target != null && current != null && target !== start) progress = Math.round(((current - start) / (target - start)) * 100);
  const name = title(p);
  return {
    id: page.id,
    url: page.url ?? null,
    name,
    level: select(p, '层级'),
    period: select(p, '周期'),
    line: select(p, '产品线'),
    metric: text(p, '指标'),
    start,
    target,
    current,
    progress: start != null && target != null && current != null ? progress : null,
    status: select(p, '状态'),
    parent: p['所属目标']?.relation?.[0]?.id ?? null,
    isExample: name.startsWith('【示例'),
  };
}

export function summarizeExperiment(page: RawPage, now = new Date()): CeoExperiment {
  const p = page.properties;
  const period = dateOf(p, '周期');
  const status = select(p, '状态');
  return {
    id: page.id,
    url: page.url ?? null,
    title: title(p),
    channel: select(p, '渠道'),
    line: select(p, '产品线'),
    status,
    start: period.start,
    end: period.end,
    metric: text(p, '核心指标'),
    baseline: num(p, '基线'),
    target: num(p, '目标'),
    result: num(p, '结果'),
    conclusion: select(p, '结论'),
    overdue: status === '进行中' && !!period.end && period.end.slice(0, 10) < dayKey(now),
  };
}

const REVIEW_ORDER: Record<string, number> = { overdue: 0, soon: 1, ok: 2 };
const STATUS_ORDER = ['验证中', '已决定', '讨论中', '已复盘', '放弃'];

export function sortDecisions(items: CeoDecision[]): CeoDecision[] {
  return [...items].sort((a, b) => {
    const ra = a.review ? REVIEW_ORDER[a.review] : 3;
    const rb = b.review ? REVIEW_ORDER[b.review] : 3;
    if (ra !== rb) return ra - rb;
    const sa = STATUS_ORDER.indexOf(a.status ?? '');
    const sb = STATUS_ORDER.indexOf(b.status ?? '');
    if (sa !== sb) return (sa < 0 ? 9 : sa) - (sb < 0 ? 9 : sb);
    return (a.daysToReview ?? 9999) - (b.daysToReview ?? 9999);
  });
}

export function buildTotals(o: Pick<CeoOverview, 'decisions' | 'okrs' | 'experiments' | 'notes'>): CeoOverview['totals'] {
  const open = o.decisions.items.filter((d) => d.status === '讨论中' || d.status === '已决定' || d.status === '验证中');
  return {
    decisionsOpen: open.length,
    reviewDue: o.decisions.items.filter((d) => d.review === 'overdue').length,
    staleDiscussions: o.decisions.items.filter((d) => d.status === '讨论中' && (d.idleDays ?? 0) >= 14).length,
    okrObjectives: o.okrs.items.filter((k) => k.level === '目标 O' && !k.isExample && k.status !== '放弃').length,
    experimentsRunning: o.experiments.items.filter((e) => e.status === '进行中').length,
    newNotes: o.notes.items.filter((n) => n.status === '新').length,
  };
}

// ---------------------------------------------------------------- service

export class CeoHubService {
  private cache: { at: number; value: CeoOverview } | null = null;

  constructor(
    private readonly config: CeoHubConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call(method: string, path: string, body?: unknown): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const res = await this.fetchImpl(`https://api.notion.com/v1/${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.config.token}`, 'Notion-Version': this.config.version, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new CeoHubError('NOTION_ERROR', `Notion 返回 ${res.status}`);
    return res.json();
  }

  private async rows(ds: string, sort: 'last_edited_time' | 'created_time' = 'last_edited_time'): Promise<RawPage[]> {
    const out: RawPage[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 3; i += 1) {
      const res = await this.call('POST', `data_sources/${ds}/query`, { page_size: 100, sorts: [{ timestamp: sort, direction: 'descending' }], ...(cursor ? { start_cursor: cursor } : {}) });
      out.push(...(res.results as RawPage[]));
      if (!res.has_more) break;
      cursor = res.next_cursor;
    }
    return out;
  }

  async getOverview(opts: { refresh?: boolean; now?: Date } = {}): Promise<CeoOverview> {
    const now = opts.now ?? new Date();
    if (demoMode()) return demoCeoOverview(now);
    if (!opts.refresh && this.cache && now.getTime() - this.cache.at < 60_000) return this.cache.value;
    const empty = <T,>(error: string | null): CeoSection<T> => ({ ok: false, error, items: [] });
    const ids = this.config.ids;
    if (!this.config.token || !ids) {
      const reason = !this.config.token ? '未配置 NOTION_API_KEY（在 backend/.env.local 中设置）' : '还没有 data/ceo-hub.json（Notion 经营中枢的数据库 id）';
      return { generatedAt: now.toISOString(), configured: false, hubUrl: null, decisions: empty(reason), okrs: empty(reason), experiments: empty(reason), notes: empty(reason), totals: { decisionsOpen: 0, reviewDue: 0, staleDiscussions: 0, okrObjectives: 0, experimentsRunning: 0, newNotes: 0 } };
    }
    const section = async <T,>(ds: string, map: (p: RawPage) => T, sort?: 'created_time'): Promise<CeoSection<T>> => {
      try {
        return { ok: true, error: null, items: (await this.rows(ds, sort)).map(map) };
      } catch (e) {
        return empty<T>(e instanceof Error ? e.message : '读取失败');
      }
    };
    const [decisions, okrs, experiments, notes] = await Promise.all([
      section(ids.decisionDs, (p) => summarizeDecision(p, now)),
      section(ids.okrDs, summarizeOkr),
      section(ids.experimentsDs, (p) => summarizeExperiment(p, now)),
      section(ids.notesDs, summarizeNote, 'created_time'),
    ]);
    decisions.items = sortDecisions(decisions.items);
    const partial = { decisions, okrs, experiments, notes };
    const value: CeoOverview = { generatedAt: now.toISOString(), configured: true, hubUrl: `https://www.notion.so/${ids.hubPageId.replace(/-/g, '')}`, ...partial, totals: buildTotals(partial) };
    this.cache = { at: now.getTime(), value };
    return value;
  }

  /** 一个 Epic 下任务的进度（任务库里 Epic 关联到这个页面的行；Archived 不算） */
  async epicTasks(epicPageId: string): Promise<{ total: number; done: number; doing: number; todo: number } | null> {
    const ids = this.config.ids;
    if (!this.config.token || !ids?.taskDs) return null;
    const res = await this.call('POST', `data_sources/${ids.taskDs}/query`, { page_size: 100, filter: { property: 'Epic', relation: { contains: epicPageId } } });
    const out = { total: 0, done: 0, doing: 0, todo: 0 };
    for (const p of res.results as RawPage[]) {
      const status: string | undefined = p.properties?.Status?.status?.name;
      if (status === 'Archived') continue;
      out.total += 1;
      if (status === 'Done') out.done += 1;
      else if (status === 'Doing' || status === 'Review') out.doing += 1;
      else out.todo += 1;
    }
    return out;
  }

  private ensureWritable(): CeoHubIds {
    if (!this.config.token || !this.config.ids) throw new CeoHubError('NOT_CONFIGURED', 'Notion 经营中枢还没有配置');
    return this.config.ids;
  }

  async addNote(input: { text?: unknown; type?: unknown; tags?: unknown; detail?: unknown; date?: unknown }, now = new Date()): Promise<CeoNote> {
    const ids = this.ensureWritable();
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (!text) throw new CeoHubError('BAD_TEXT', '要点内容不能为空');
    if (text.length > 500) throw new CeoHubError('BAD_TEXT', '要点太长了（最多 500 字），长内容放到详细说明里');
    const type = typeof input.type === 'string' ? input.type : '洞察';
    if (!(NOTE_TYPES as readonly string[]).includes(type)) throw new CeoHubError('BAD_TYPE', `类型必须是 ${NOTE_TYPES.join(' / ')}`);
    const tags = Array.isArray(input.tags) ? input.tags.map(String) : [];
    const badTag = tags.find((t) => !(NOTE_TAGS as readonly string[]).includes(t));
    if (badTag) throw new CeoHubError('BAD_TAG', `标签只能是 ${NOTE_TAGS.join(' / ')}，收到：${badTag}`);
    const date = typeof input.date === 'string' && input.date ? input.date : dayKey(now);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new CeoHubError('BAD_DATE', '日期必须是 YYYY-MM-DD');
    const detail = typeof input.detail === 'string' ? input.detail.trim().slice(0, 4000) : '';
    const props: Props = {
      要点: { title: [{ text: { content: text.slice(0, 200) } }] },
      类型: { select: { name: type } },
      来源: { select: { name: '工作台' } },
      状态: { select: { name: '新' } },
      日期: { date: { start: date } },
    };
    if (tags.length) props['标签'] = { multi_select: tags.map((name) => ({ name })) };
    const page = (await this.call('POST', 'pages', { parent: { type: 'data_source_id', data_source_id: ids.notesDs }, properties: props })) as RawPage;
    const body = [detail, text.length > 200 ? text : ''].filter(Boolean);
    if (body.length) {
      await this.call('PATCH', `blocks/${page.id}/children`, {
        children: body.flatMap((t) => t.match(/[\s\S]{1,1900}/g) ?? []).map((t) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: t } }] } })),
      });
    }
    this.cache = null;
    return summarizeNote(page);
  }

  async setNoteStatus(id: string, status: unknown): Promise<CeoNote> {
    this.ensureWritable();
    if (typeof status !== 'string' || !(NOTE_STATUSES as readonly string[]).includes(status)) throw new CeoHubError('BAD_STATUS', `状态必须是 ${NOTE_STATUSES.join(' / ')}`);
    if (!/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(id)) throw new CeoHubError('BAD_ID', '页面 id 不对');
    // 只允许改「要点纪要」库里的页面，不能借这个接口改 Notion 里别的页面
    const existing = await this.call('GET', `pages/${id}`);
    if (existing?.parent?.data_source_id !== this.config.ids!.notesDs) throw new CeoHubError('FORBIDDEN', '这个页面不在要点纪要里');
    const page = (await this.call('PATCH', `pages/${id}`, { properties: { 状态: { select: { name: status } } } })) as RawPage;
    this.cache = null;
    return summarizeNote(page);
  }
}
