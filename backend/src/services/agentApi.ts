import { timingSafeEqual } from 'node:crypto';
import { CheckinService, type CheckinOverview } from './checkin';
import { WORK_LINES, WORK_TYPES, WorkLogError, WorkLogService, localDateKey, validateWork, type WorkEntry, type WorkLine, type WorkType } from './workLog';

/**
 * API for local AI agents such as OpenClaw, Claude Code or WorkBuddy (non-browser clients). Deliberately small: log / undo work hours, tick the daily check-in,
 * and read a compact summary. Everything is local; there is no way to read secrets or touch other data from here.
 */

const DAY = 86_400_000;
export const DUPLICATE_WINDOW_MS = 2 * 60_000;

export const LINE_LABELS: Record<WorkLine, string> = {
  content: '公众号业务（写内容、发文章、运营私域社群；其他产品线的主要流量来源）',
  xhs: '小红书业务（笔记发布、涨粉、引流到公众号或产品）',
  demo: '示例产品（你自己的网站 / 订阅类产品）',
  infra: '自动化与工具（自动化脚本、agent、服务器、备份、维护）',
  agent: 'AI 学习与实践（学习和实验 AI agent、做 AI 工具本身）',
  other: '其他',
};

export const TYPE_LABELS: Record<WorkType, string> = {
  产品研发: '产品研发（写功能、修 bug、安全加固、做产品）',
  内容运营: '内容运营（写稿、审稿、发文章、整理资料、每日打卡）',
  Growth流量增长: 'Growth流量增长（宣传推广、渠道分发、引流、SEO、投放）',
  AI自动化: 'AI自动化（做 / 修自动化、agent、脚本、AI 工具）',
  平台运维: '平台运维（服务器、安全、备份、监控、排查）',
  商业化变现: '商业化变现（定价、收款、变现方案、变现渠道）',
  客户咨询服务: '客户咨询服务（给客户做诊断、咨询、搭建、交付、面试辅导，写报价和方案）',
  经营管理: '经营管理（规划、决策、OKR、复盘、财务、和顾问讨论、搭经营体系）',
  学习研究: '学习研究（学新工具和课程、做实验、调研、可行性验证）',
};

export class AgentApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) {
    super(message);
  }
}

export interface AuthInput {
  authorization: string | undefined;
  origin: string | undefined;
}

/** Bearer-token check. Browsers (requests with an Origin header) are refused even with a token. */
export function checkAgentAuth(input: AuthInput, token: string | null): { ok: true } | { ok: false; status: number; code: string; message: string } {
  if (!token) return { ok: false, status: 503, code: 'AGENT_API_DISABLED', message: '未配置 WORKBENCH_AGENT_TOKEN，Agent 接口已禁用' };
  if (input.origin) return { ok: false, status: 403, code: 'BROWSER_NOT_ALLOWED', message: 'Agent 接口不接受来自浏览器的请求' };
  const m = /^Bearer (.+)$/.exec(input.authorization ?? '');
  const a = Buffer.from(m?.[1] ?? '');
  const b = Buffer.from(token);
  if (!m || a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, status: 401, code: 'UNAUTHORIZED', message: '令牌无效' };
  return { ok: true };
}

export class RateLimiter {
  private hits: number[] = [];

  constructor(private readonly max: number, private readonly windowMs: number) {}

  allow(now = Date.now()): boolean {
    this.hits = this.hits.filter((t) => now - t < this.windowMs);
    if (this.hits.length >= this.max) return false;
    this.hits.push(now);
    return true;
  }
}

function weekStart(todayKey: string): string {
  const [y, m, d] = todayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
  return localDateKey(dt.getTime());
}

const round = (n: number) => Math.round(n * 100) / 100;

export interface AgentEntryView {
  id: number;
  date: string;
  line: WorkLine;
  type: WorkType;
  hours: number;
  note: string;
  outcome: string | null;
  source: string;
}

const view = (e: WorkEntry): AgentEntryView => ({ id: e.id, date: e.date, line: e.line, type: e.type, hours: e.hours, note: e.note, outcome: e.outcome, source: e.source });

export class AgentApiService {
  constructor(private readonly work: WorkLogService, private readonly checkin: CheckinService) {}

  options(now = Date.now()) {
    const c = this.checkin.overview(undefined, now);
    return {
      today: localDateKey(now),
      lines: WORK_LINES.map((id) => ({ id, label: LINE_LABELS[id] })),
      types: WORK_TYPES.map((id) => ({ id, label: TYPE_LABELS[id] })),
      checkinItems: c.items.map((i) => ({ id: i.id, label: i.label, minutes: i.minutes, automated: i.automated })),
      hoursRule: '0.25 到 16 小时，按 0.25 取整；没有明确时长就先问用户，不要猜。',
    };
  }

  private totals(now: number, date?: string) {
    const today = localDateKey(now);
    const day = date ?? today;
    const start = weekStart(day);
    const all = this.work.overview(60, now).entries;
    const dayEntries = all.filter((e) => e.date === day);
    const weekEntries = all.filter((e) => e.date >= start && e.date <= localDateKey(Date.parse(`${start}T12:00:00`) + 6 * DAY));
    const byLine: Record<string, number> = {};
    for (const e of weekEntries) byLine[e.line] = round((byLine[e.line] ?? 0) + e.hours);
    return {
      date: day,
      dayHours: round(dayEntries.reduce((a, e) => a + e.hours, 0)),
      weekStart: start,
      weekHours: round(weekEntries.reduce((a, e) => a + e.hours, 0)),
      weekByLine: byLine,
      dayEntries: dayEntries.map(view),
    };
  }

  summary(date?: string, now = Date.now()) {
    const t = this.totals(now, date);
    const c: CheckinOverview = this.checkin.overview(date, now);
    return {
      date: t.date,
      dayHours: t.dayHours,
      entries: t.dayEntries,
      week: { start: t.weekStart, hours: t.weekHours, byLine: t.weekByLine },
      checkin: { done: c.done, total: c.total, items: c.items.map((i) => ({ id: i.id, label: i.label, checked: i.checked })) },
    };
  }

  addWork(input: Record<string, unknown>, now = Date.now()) {
    const date = input.date ? String(input.date) : localDateKey(now);
    const parsed = validateWork({ ...input, date }, now);
    const rawKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.replace(/[^\w.:-]/g, '').slice(0, 64) : '';
    const externalKey = rawKey ? `agent:${rawKey}` : null;
    const store = this.work.store;
    const dup = (externalKey ? store.findByKey(externalKey) : undefined) ?? store.findRecentDuplicate(parsed, 'agent', DUPLICATE_WINDOW_MS, now);
    const entry = dup ?? store.add(parsed, { source: 'agent', externalKey });
    const t = this.totals(now, parsed.date);
    return { ok: true, duplicate: Boolean(dup), entry: view(entry), dayHours: t.dayHours, weekHours: t.weekHours, message: dup ? '这条记录刚刚已经记过了，没有重复添加。' : `已记录：${parsed.date} · ${LINE_LABELS[parsed.line]} · ${parsed.hours} 小时。` };
  }

  undoWork(id: unknown, now = Date.now()) {
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0) throw new AgentApiError('BAD_ID', 'id 无效');
    const e = this.work.store.get(n);
    if (!e) throw new AgentApiError('NOT_FOUND', '找不到这条记录', 404);
    if (e.source !== 'agent') throw new AgentApiError('NOT_AGENT_ENTRY', '只能撤销通过 Agent 接口记录的条目；其他记录请在工作台里删除', 403);
    this.work.store.remove(n);
    const t = this.totals(now, e.date);
    return { ok: true, removed: view(e), dayHours: t.dayHours, weekHours: t.weekHours };
  }

  setCheckin(input: { itemId?: unknown; checked?: unknown; date?: unknown }, now = Date.now()) {
    const date = input.date ? String(input.date) : localDateKey(now);
    const o = this.checkin.setChecked({ date, itemId: input.itemId, checked: input.checked === true || input.checked === 'true' }, now);
    return { ok: true, date: o.date, done: o.done, total: o.total, recordedMinutes: o.recordedMinutes, items: o.items.map((i) => ({ id: i.id, label: i.label, checked: i.checked })) };
  }
}

export { WorkLogError };
