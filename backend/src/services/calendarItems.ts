import { isValidIanaTimeZone } from '../config/runtimeConfig';
import type { BusyInterval } from './planning';
import { productivity, getSettings } from '../db';
import { OPC_CALENDAR_NAME } from '../connectors/types';

/**
 * 日历事件本地存储的读取侧：连接器（目前是飞书日历）把事件快照写入
 * agenda_event_cache / agenda_sync_windows，这里负责把它们汇总成
 * 「事件视图」和「忙闲区间」供今日总览与排程使用。只读，不做外部写入。
 */

export type BusyStatus = 'fresh' | 'stale' | 'unknown' | 'partial' | 'blocked';

export interface AgendaEventView {
  provider: 'feishu' | 'workbench';
  canonicalEventKey: string;
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  availability: string;
  readonly: boolean;
  ownedByWorkbench: boolean;
  calendarName: string;
  tentative: boolean;
}

export const AGENDA_WINDOW_DAYS = 7;

export function startOfZonedDay(now: Date, timeZone: string): Date {
  const locale = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const day = locale.format(now);
  const probe = new Date(`${day}T12:00:00.000Z`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(probe);
  const hh = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const mm = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  const ss = Number(parts.find((p) => p.type === 'second')?.value || 0);
  return new Date(probe.getTime() - (hh * 3600 + mm * 60 + ss) * 1000);
}

export function defaultAgendaRange(now = new Date(), timeZone = 'Asia/Shanghai'): { from: Date; to: Date } {
  const from = startOfZonedDay(now, timeZone);
  const to = new Date(from.getTime() + AGENDA_WINDOW_DAYS * 24 * 3600 * 1000);
  return { from, to };
}

export function resolveTimeZone(raw?: string): string {
  const settings = getSettings();
  const zone = raw || String(settings.timezone || 'Asia/Shanghai');
  if (!isValidIanaTimeZone(zone)) throw new Error('时区无效');
  return zone;
}

export function maxSpanOk(from: Date, to: Date): boolean {
  return to.getTime() - from.getTime() <= (AGENDA_WINDOW_DAYS + 1) * 24 * 3600 * 1000 && to > from;
}

function windowCovers(windowRow: Record<string, unknown> | undefined, fromAt: string, toAt: string, timezone: string): boolean {
  if (!windowRow) return false;
  if (Number(windowRow.snapshot_complete) !== 1 || String(windowRow.status) !== 'ok') return false;
  const winTz = String(windowRow.timezone || '');
  if (winTz && winTz !== timezone) return false;
  const winFrom = Date.parse(String(windowRow.from_at || ''));
  const winTo = Date.parse(String(windowRow.to_at || ''));
  const reqFrom = Date.parse(fromAt);
  const reqTo = Date.parse(toAt);
  if (!Number.isFinite(winFrom) || !Number.isFinite(winTo) || !Number.isFinite(reqFrom) || !Number.isFinite(reqTo)) return false;
  return winFrom <= reqFrom && winTo >= reqTo;
}

function windowFresh(windowRow: Record<string, unknown> | undefined): boolean {
  if (!windowRow) return false;
  const staleAfter = String(windowRow.stale_after || '');
  if (staleAfter && new Date(staleAfter).getTime() < Date.now()) return false;
  return Boolean(windowRow.last_success_at);
}

/** 把飞书日历事件写入本地缓存（覆盖式快照 + 同步窗口记录） */
export function persistFeishuAgenda(events: Array<{
  canonicalEventKey: string;
  calendarIdentifier?: string;
  eventIdentifier: string;
  occurrenceStartAt: string;
  startAt: string;
  endAt: string;
  title: string;
  allDay?: boolean;
  availability?: string;
  timezone?: string;
}>, range: { fromAt: string; toAt: string; timezone: string; complete: boolean; status: string; errorCode?: string | null }): void {
  productivity.commitAgendaProvider({
    provider: 'feishu',
    events: range.complete
      ? events.map((ev) => ({
          provider: 'feishu',
          canonical_event_key: ev.canonicalEventKey,
          calendar_identifier: ev.calendarIdentifier || 'feishu',
          event_identifier: ev.eventIdentifier,
          occurrence_start_at: ev.occurrenceStartAt,
          calendar_name: 'feishu',
          title: ev.title,
          start_at: ev.startAt,
          end_at: ev.endAt,
          original_timezone: ev.timezone || range.timezone,
          all_day: ev.allDay ? 1 : 0,
          all_day_local_start: null,
          all_day_local_end: null,
          availability: ev.availability || 'busy',
          readonly: 1,
          owned_by_workbench: 0,
          calendar_type: 'standard',
          last_seen_at: new Date().toISOString(),
        }))
      : [],
    fromAt: range.fromAt,
    toAt: range.toAt,
    timezone: range.timezone,
    complete: range.complete,
    status: range.status,
    errorCode: range.errorCode,
  });
}

export function loadAgendaViews(fromAt: string, toAt: string): AgendaEventView[] {
  const cached = productivity.listAgendaEvents(fromAt, toAt);
  return cached.map((row) => ({
    provider: String(row.provider) === 'feishu' ? 'feishu' : 'workbench',
    canonicalEventKey: String(row.canonical_event_key),
    title: String(row.title || ''),
    startAt: String(row.start_at),
    endAt: String(row.end_at),
    allDay: Number(row.all_day) === 1,
    availability: String(row.availability || 'busy'),
    readonly: Number(row.readonly) === 1,
    ownedByWorkbench: Number(row.owned_by_workbench) === 1,
    calendarName: String(row.calendar_name || ''),
    tentative: String(row.availability) === 'tentative',
  }));
}

export function requiredProviders(): Array<'feishu'> {
  const settings = getSettings();
  return settings.feishuEnabled !== false ? ['feishu'] : [];
}

export function serverBusyIntervals(fromAt: string, toAt: string, timezone?: string): { busy: BusyInterval[]; busyStatus: BusyStatus; coverageError?: string } {
  const tz = timezone || resolveTimeZone();
  const settings = getSettings();
  for (const provider of requiredProviders()) {
    const win = productivity.latestAgendaWindow(provider);
    if (!windowFresh(win) || !windowCovers(win, fromAt, toAt, tz)) {
      return { busy: [], busyStatus: 'blocked', coverageError: `${provider}_coverage` };
    }
  }
  const blockHolidays = settings.blockAllDayHolidays === true;
  const busy: BusyInterval[] = [];
  for (const row of productivity.listAgendaEvents(fromAt, toAt)) {
    if (String(row.availability) === 'free') continue;
    if (String(row.deleted_at || '')) continue;
    if (Number(row.all_day) === 1 && (String(row.calendar_type) === 'birthday' || String(row.calendar_type) === 'subscription') && !blockHolidays) {
      continue;
    }
    const source = Number(row.owned_by_workbench) === 1 ? 'workbench' : 'feishu';
    busy.push({ startAt: String(row.start_at), endAt: String(row.end_at), source, title: String(row.title || '') });
  }
  for (const mapping of productivity.listActiveCalendarMappings()) {
    if (mapping.end_at <= fromAt || mapping.start_at >= toAt) continue;
    busy.push({ startAt: mapping.start_at, endAt: mapping.end_at, source: 'workbench', title: OPC_CALENDAR_NAME });
  }
  return { busy, busyStatus: 'fresh' };
}

export function todayPlanningBusy(fromAt: string, toAt: string, timezone?: string): {
  busy: BusyInterval[];
  busyStatus: BusyStatus;
  feishuOk: boolean;
  feishuOverlay: boolean;
  warning: string | null;
  unverified: boolean;
} {
  const tz = timezone || resolveTimeZone();
  const settings = getSettings();
  const feishuWin = productivity.latestAgendaWindow('feishu');
  const feishuRequired = settings.feishuEnabled !== false;
  const feishuOk = !feishuRequired || Boolean(windowFresh(feishuWin) && windowCovers(feishuWin, fromAt, toAt, tz));
  const unverified = feishuRequired && !feishuOk;
  const warning = unverified ? '未叠加飞书日程' : null;
  const blockHolidays = settings.blockAllDayHolidays === true;
  const busy: BusyInterval[] = [];
  for (const row of productivity.listAgendaEvents(fromAt, toAt)) {
    if (String(row.availability) === 'free') continue;
    if (String(row.deleted_at || '')) continue;
    const provider = String(row.provider);
    if (provider === 'feishu' && !feishuOk) continue;
    if (Number(row.all_day) === 1 && (String(row.calendar_type) === 'birthday' || String(row.calendar_type) === 'subscription') && !blockHolidays) {
      continue;
    }
    const source = Number(row.owned_by_workbench) === 1 ? 'workbench' : 'feishu';
    busy.push({ startAt: String(row.start_at), endAt: String(row.end_at), source, title: String(row.title || '') });
  }
  for (const mapping of productivity.listActiveCalendarMappings()) {
    if (mapping.end_at <= fromAt || mapping.start_at >= toAt) continue;
    busy.push({ startAt: mapping.start_at, endAt: mapping.end_at, source: 'workbench', title: OPC_CALENDAR_NAME });
  }
  return {
    busy,
    busyStatus: unverified ? 'partial' : 'fresh',
    feishuOk,
    feishuOverlay: Boolean(feishuRequired && feishuOk),
    warning,
    unverified,
  };
}

export { OPC_CALENDAR_NAME };
