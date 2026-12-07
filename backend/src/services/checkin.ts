import { localDateKey, validateWork, WORK_LINES, WORK_TYPES, type WorkInput, type WorkLine, type WorkLogService, type WorkType } from './workLog';

/**
 * Daily check-in: the recurring things done every day. Ticking one records its time in the work log
 * (e.g. 30 minutes) and un-ticking removes exactly that auto-created entry again.
 * Local only; nothing is sent anywhere.
 */

const DAY = 86_400_000;
export const MINUTE_CHOICES = [0, 15, 30, 45, 60, 90, 120] as const;

export interface CheckinItemDef {
  id: string;
  label: string;
  hint: string;
  line: WorkLine;
  type: WorkType;
  defaultMinutes: number;
  automated: boolean;
}

export const DEFAULT_ITEMS: CheckinItemDef[] = [
  { id: 'wechat-publish', label: '发布一篇公众号文章', hint: '写好或挑好一篇稿子，发到公众号', line: 'content', type: '内容运营', defaultMinutes: 30, automated: false },
  { id: 'xhs-note', label: '发布一条小红书笔记', hint: '把内容改成小红书笔记并发布', line: 'xhs', type: '内容运营', defaultMinutes: 30, automated: false },
  { id: 'metrics-log', label: '记录今日关键数据', hint: '把今天各产品线的关键数字记下来', line: 'other', type: '内容运营', defaultMinutes: 15, automated: false },
  { id: 'day-review', label: '复盘一件事', hint: '写一句今天做成 / 没做成的事', line: 'other', type: '内容运营', defaultMinutes: 15, automated: false },
];

export class CheckinError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export interface CheckinItemView extends CheckinItemDef {
  minutes: number;
  checked: boolean;
  checkedAt: string | null;
  recordedMinutes: number;
}

export interface CheckinOverview {
  generatedAt: string;
  date: string;
  today: string;
  items: CheckinItemView[];
  done: number;
  total: number;
  recordedMinutes: number;
  history: Array<{ date: string; done: number; total: number }>;
  fullStreak: number;
  minuteChoices: readonly number[];
}

export class CheckinService {
  constructor(private readonly work: WorkLogService, private readonly items: CheckinItemDef[] = DEFAULT_ITEMS) {
    const db = work.store.database;
    db.exec(`CREATE TABLE IF NOT EXISTS checkin_settings (
      item_id TEXT PRIMARY KEY,
      minutes INTEGER NOT NULL
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS daily_checkins (
      date TEXT NOT NULL,
      item_id TEXT NOT NULL,
      minutes INTEGER NOT NULL,
      work_log_id INTEGER,
      checked_at TEXT NOT NULL,
      PRIMARY KEY (date, item_id)
    )`);
  }

  private get db() {
    return this.work.store.database;
  }

  private def(itemId: unknown): CheckinItemDef {
    const d = this.items.find((i) => i.id === itemId);
    if (!d) throw new CheckinError('UNKNOWN_ITEM', '未知的打卡项');
    return d;
  }

  private minutesFor(d: CheckinItemDef): number {
    const row = this.db.prepare('SELECT minutes FROM checkin_settings WHERE item_id = ?').get(d.id) as { minutes: number } | undefined;
    return row ? row.minutes : d.defaultMinutes;
  }

  private checkDate(date: unknown, now: number): string {
    const s = String(date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new CheckinError('BAD_DATE', '日期格式应为 YYYY-MM-DD');
    if (s > localDateKey(now)) throw new CheckinError('FUTURE_DATE', '不能给未来的日期打卡');
    if (s < localDateKey(now - 60 * DAY)) throw new CheckinError('OLD_DATE', '只能补打最近 60 天内的卡');
    return s;
  }

  private workInput(d: CheckinItemDef, date: string, minutes: number): WorkInput {
    return validateWork({ date, line: d.line, type: d.type, hours: minutes / 60, note: `打卡：${d.label}`, outcome: null }, Date.parse(`${date}T12:00:00`) + DAY);
  }

  overview(date?: string, now = Date.now()): CheckinOverview {
    const today = localDateKey(now);
    const day = date ? this.checkDate(date, now) : today;
    const rows = this.db.prepare('SELECT item_id AS id, minutes, checked_at AS at FROM daily_checkins WHERE date = ?').all(day) as Array<{ id: string; minutes: number; at: string }>;
    const byId = new Map(rows.map((r) => [r.id, r] as const));
    const items = this.items.map<CheckinItemView>((d) => {
      const r = byId.get(d.id);
      return { ...d, minutes: this.minutesFor(d), checked: Boolean(r), checkedAt: r?.at ?? null, recordedMinutes: r?.minutes ?? 0 };
    });
    const since = localDateKey(now - 13 * DAY);
    const hist = this.db.prepare('SELECT date, COUNT(*) AS n FROM daily_checkins WHERE date >= ? GROUP BY date').all(since) as Array<{ date: string; n: number }>;
    const histMap = new Map(hist.map((h) => [h.date, h.n] as const));
    const total = this.items.length;
    const history = Array.from({ length: 14 }, (_, i) => {
      const dkey = localDateKey(now - (13 - i) * DAY);
      return { date: dkey, done: Math.min(histMap.get(dkey) ?? 0, total), total };
    });
    let fullStreak = 0;
    for (let i = history.length - 1; i >= 0; i -= 1) {
      if (history[i].done === total && total > 0) fullStreak += 1;
      else if (i === history.length - 1) continue;
      else break;
    }
    return {
      generatedAt: new Date(now).toISOString(),
      date: day,
      today,
      items,
      done: items.filter((i) => i.checked).length,
      total,
      recordedMinutes: items.reduce((a, i) => a + i.recordedMinutes, 0),
      history,
      fullStreak,
      minuteChoices: MINUTE_CHOICES,
    };
  }

  /** Tick or un-tick an item for a day. Idempotent: ticking twice does not create a second work-log entry. */
  setChecked(input: { date?: unknown; itemId?: unknown; checked?: unknown }, now = Date.now()): CheckinOverview {
    const d = this.def(input.itemId);
    const date = this.checkDate(input.date, now);
    const existing = this.db.prepare('SELECT minutes, work_log_id AS wl FROM daily_checkins WHERE date = ? AND item_id = ?').get(date, d.id) as { minutes: number; wl: number | null } | undefined;
    const tx = this.db.transaction(() => {
      if (input.checked) {
        if (existing) return;
        const minutes = this.minutesFor(d);
        const wl = minutes > 0 ? this.work.store.add(this.workInput(d, date, minutes), { source: 'checkin' }).id : null;
        this.db.prepare('INSERT INTO daily_checkins (date, item_id, minutes, work_log_id, checked_at) VALUES (?, ?, ?, ?, ?)').run(date, d.id, minutes, wl, new Date(now).toISOString());
      } else if (existing) {
        if (existing.wl != null) this.work.store.remove(existing.wl);
        this.db.prepare('DELETE FROM daily_checkins WHERE date = ? AND item_id = ?').run(date, d.id);
      }
    });
    tx();
    return this.overview(date, now);
  }

  /** Change an item's usual minutes; if it is already ticked on `date`, its work-log entry follows. */
  setMinutes(input: { itemId?: unknown; minutes?: unknown; date?: unknown }, now = Date.now()): CheckinOverview {
    const d = this.def(input.itemId);
    const minutes = Number(input.minutes);
    if (!(MINUTE_CHOICES as readonly number[]).includes(minutes)) throw new CheckinError('BAD_MINUTES', '时长只能是 0、15、30、45、60、90、120 分钟之一');
    const date = input.date ? this.checkDate(input.date, now) : localDateKey(now);
    const tx = this.db.transaction(() => {
      this.db.prepare('INSERT INTO checkin_settings (item_id, minutes) VALUES (?, ?) ON CONFLICT(item_id) DO UPDATE SET minutes = excluded.minutes').run(d.id, minutes);
      const existing = this.db.prepare('SELECT work_log_id AS wl FROM daily_checkins WHERE date = ? AND item_id = ?').get(date, d.id) as { wl: number | null } | undefined;
      if (!existing) return;
      if (existing.wl != null) this.work.store.remove(existing.wl);
      const wl = minutes > 0 ? this.work.store.add(this.workInput(d, date, minutes), { source: 'checkin' }).id : null;
      this.db.prepare('UPDATE daily_checkins SET minutes = ?, work_log_id = ? WHERE date = ? AND item_id = ?').run(minutes, wl, date, d.id);
    });
    tx();
    return this.overview(date, now);
  }
}

export { WORK_LINES, WORK_TYPES };
