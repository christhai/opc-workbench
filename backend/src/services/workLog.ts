import Database from 'better-sqlite3';
import { WORK_LINES, normalizeLine, type WorkLine } from './productLines';
import { demoMode, demoWorkLogEntries } from './demoData';

/**
 * Work log: how many hours went into which product line, doing what.
 * Entirely local (private SQLite file); entries are typed in by the owner and can be deleted again.
 */

export { WORK_LINES };
export type { WorkLine };
/** 工作类型和 Notion 任务库的 Sub-Catalog 是同一组（名字一模一样），首页“工作内容分布”直接按它汇总。 */
export const WORK_TYPES = ['产品研发', '内容运营', 'Growth流量增长', 'AI自动化', '平台运维', '商业化变现', '客户咨询服务', '经营管理', '学习研究'] as const;
export type WorkType = (typeof WORK_TYPES)[number];

/** 旧的英文类型：老的 OpenClaw 技能、旧记录还会用，统一换成新类型 */
export const LEGACY_TYPES: Record<string, WorkType> = {
  build: '产品研发',
  content: '内容运营',
  distribution: 'Growth流量增长',
  growth: 'Growth流量增长',
  operations: '平台运维',
  automation: 'AI自动化',
  analysis: 'Growth流量增长',
};

export function normalizeType(v: unknown): WorkType | null {
  const s = String(v ?? '').trim();
  if ((WORK_TYPES as readonly string[]).includes(s)) return s as WorkType;
  return LEGACY_TYPES[s.toLowerCase()] ?? null;
}

const DAY = 86_400_000;

export class WorkLogError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export interface WorkInput {
  date: string;
  line: WorkLine;
  type: WorkType;
  hours: number;
  note: string;
  outcome: string | null;
}

export type WorkSource = 'ui' | 'checkin' | 'agent';

export interface WorkEntry extends WorkInput {
  id: number;
  createdAt: string;
  source: WorkSource;
}

export function localDateKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Monday of the week containing `todayKey` (YYYY-MM-DD, local calendar). */
export function weekStartKey(todayKey: string): string {
  const [y, m, d] = todayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
  return localDateKey(dt.getTime());
}

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function validateWork(input: Record<string, unknown>, now = Date.now()): WorkInput {
  const date = String(input.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw new WorkLogError('BAD_DATE', '日期格式应为 YYYY-MM-DD');
  if (date > localDateKey(now + DAY)) throw new WorkLogError('FUTURE_DATE', '日期不能是未来');
  if (date < localDateKey(now - 400 * DAY)) throw new WorkLogError('OLD_DATE', '日期太久远');
  if (!(WORK_LINES as readonly string[]).includes(String(input.line))) throw new WorkLogError('BAD_LINE', '请选择产品线');
  const type = normalizeType(input.type);
  if (!type) throw new WorkLogError('BAD_TYPE', `请选择工作类型：${WORK_TYPES.join('、')}`);
  const raw = typeof input.hours === 'string' && input.hours.trim() !== '' ? Number(input.hours) : input.hours;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new WorkLogError('BAD_HOURS', '工时无效');
  const hours = Math.round(raw * 4) / 4;
  if (hours < 0.25 || hours > 16) throw new WorkLogError('BAD_HOURS', '工时应在 0.25 到 16 小时之间');
  const note = clean(input.note, 160);
  const outcome = clean(input.outcome, 160) || null;
  return { date, line: String(input.line) as WorkLine, type, hours, note, outcome };
}

/** Rows written by older versions may carry retired line ids; they read back as `demo` (no destructive migration). */
function normalizeEntry(e: WorkEntry | undefined): WorkEntry | undefined {
  return e ? { ...e, line: normalizeLine(e.line) } : e;
}

export class WorkLogStore {
  private readonly db: Database.Database;

  /** Shared with the daily check-in tables so that a tick and its work-log entry are written in one transaction. */
  get database(): Database.Database {
    return this.db;
  }

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`CREATE TABLE IF NOT EXISTS work_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      line TEXT NOT NULL,
      type TEXT NOT NULL,
      hours REAL NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      outcome TEXT,
      created_at TEXT NOT NULL
    )`);
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_work_log_date ON work_log(date)');
    const cols = (this.db.prepare('PRAGMA table_info(work_log)').all() as Array<{ name: string }>).map((c) => c.name);
    if (!cols.includes('source')) this.db.exec("ALTER TABLE work_log ADD COLUMN source TEXT NOT NULL DEFAULT 'ui'");
    if (!cols.includes('external_key')) this.db.exec('ALTER TABLE work_log ADD COLUMN external_key TEXT');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_work_log_external_key ON work_log(external_key) WHERE external_key IS NOT NULL');
    this.migrateTypes();
  }

  /** 旧类型换成和 Notion Sub-Catalog 对齐的新类型（可以重复执行）；每日打卡的工时一律是内容运营。 */
  private migrateTypes(): void {
    const run = this.db.prepare('UPDATE work_log SET type = ? WHERE type = ?');
    this.db.transaction(() => {
      this.db.prepare("UPDATE work_log SET type = '内容运营' WHERE source = 'checkin' AND type != '内容运营'").run();
      for (const [old, next] of Object.entries(LEGACY_TYPES)) {
        for (const spelled of new Set([old, old[0].toUpperCase() + old.slice(1)])) run.run(next, spelled);
      }
    })();
  }

  add(e: WorkInput, opts: { source?: WorkSource; externalKey?: string | null } = {}): WorkEntry {
    const createdAt = new Date().toISOString();
    const source = opts.source ?? 'ui';
    const r = this.db
      .prepare('INSERT INTO work_log (date, line, type, hours, note, outcome, created_at, source, external_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(e.date, e.line, e.type, e.hours, e.note, e.outcome, createdAt, source, opts.externalKey ?? null);
    return { ...e, id: Number(r.lastInsertRowid), createdAt, source };
  }

  lastCreatedAt(source: WorkSource): string | null {
    const r = this.db.prepare('SELECT MAX(created_at) AS t FROM work_log WHERE source = ?').get(source) as { t: string | null };
    return r.t ?? null;
  }

  private static readonly COLS = 'id, date, line, type, hours, note, outcome, created_at AS createdAt, source';

  list(sinceDate: string): WorkEntry[] {
    const rows = this.db.prepare(`SELECT ${WorkLogStore.COLS} FROM work_log WHERE date >= ? ORDER BY date DESC, id DESC`).all(sinceDate) as WorkEntry[];
    return rows.map((e) => normalizeEntry(e) as WorkEntry);
  }

  get(id: number): WorkEntry | undefined {
    return normalizeEntry(this.db.prepare(`SELECT ${WorkLogStore.COLS} FROM work_log WHERE id = ?`).get(id) as WorkEntry | undefined);
  }

  findByKey(key: string): WorkEntry | undefined {
    return normalizeEntry(this.db.prepare(`SELECT ${WorkLogStore.COLS} FROM work_log WHERE external_key = ?`).get(key) as WorkEntry | undefined);
  }

  /** Same entry (date, line, type, hours, note) created by `source` within the last `withinMs` — used to absorb retries. */
  findRecentDuplicate(e: WorkInput, source: WorkSource, withinMs: number, now = Date.now()): WorkEntry | undefined {
    const since = new Date(now - withinMs).toISOString();
    return this.db
      .prepare(`SELECT ${WorkLogStore.COLS} FROM work_log WHERE source = ? AND date = ? AND line = ? AND type = ? AND hours = ? AND note = ? AND created_at >= ? ORDER BY id DESC LIMIT 1`)
      .get(source, e.date, e.line, e.type, e.hours, e.note, since) as WorkEntry | undefined;
  }

  remove(id: number): boolean {
    return this.db.prepare('DELETE FROM work_log WHERE id = ?').run(id).changes > 0;
  }

  update(id: number, e: WorkInput): WorkEntry | undefined {
    const r = this.db.prepare('UPDATE work_log SET date = ?, line = ?, type = ?, hours = ?, note = ?, outcome = ? WHERE id = ?').run(e.date, e.line, e.type, e.hours, e.note, e.outcome, id);
    return r.changes > 0 ? this.get(id) : undefined;
  }

  /** True if a daily check-in row points at this entry (such entries are managed from the check-in page). */
  isLinkedToCheckin(id: number): boolean {
    try {
      return Boolean(this.db.prepare('SELECT 1 FROM daily_checkins WHERE work_log_id = ? LIMIT 1').get(id));
    } catch {
      return false;
    }
  }

  setHours(id: number, hours: number): boolean {
    return this.db.prepare('UPDATE work_log SET hours = ? WHERE id = ?').run(hours, id).changes > 0;
  }

  close(): void {
    this.db.close();
  }
}

export interface WorkLogOverview {
  generatedAt: string;
  today: string;
  since: string;
  entries: WorkEntry[];
}

export class WorkLogService {
  constructor(readonly store: WorkLogStore) {}

  overview(days = 60, now = Date.now()): WorkLogOverview {
    if (demoMode()) this.seedDemo(now);
    const n = Math.min(Math.max(Math.floor(days) || 60, 7), 400);
    const since = localDateKey(now - (n - 1) * DAY);
    return { generatedAt: new Date(now).toISOString(), today: localDateKey(now), since, entries: this.store.list(since) };
  }

  /**
   * 演示模式：给空的 work_log 灌入近 90 天的虚构工时（首页热力图、工作内容分布、周报才有内容）。
   * 只写本地演示库；用 external_key 标记，幂等——灌过一次或用户自己记过工时的库都不会再动。
   */
  seedDemo(now = Date.now()): void {
    if (this.store.findByKey('demo-seed-0')) return;
    const any = this.store.database.prepare('SELECT COUNT(*) AS n FROM work_log').get() as { n: number };
    if (any.n > 0) return;
    demoWorkLogEntries(now).forEach((e, i) => this.store.add(e, { externalKey: `demo-seed-${i}` }));
  }

  add(input: Record<string, unknown>, now = Date.now()): WorkEntry {
    return this.store.add(validateWork(input, now));
  }

  remove(id: number): boolean {
    return this.store.remove(id);
  }

  /** Edit date / line / type / hours / note / outcome of an entry. Fields that are not provided keep their value. */
  update(id: unknown, input: Record<string, unknown>, now = Date.now()): WorkEntry {
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0) throw new WorkLogError('BAD_ID', 'id 无效');
    const cur = this.store.get(n);
    if (!cur) throw new WorkLogError('NOT_FOUND', '找不到这条记录');
    if (cur.source === 'checkin' || this.store.isLinkedToCheckin(n)) {
      throw new WorkLogError('CHECKIN_LINKED', '这条记录来自每日打卡：请在“每日打卡”页取消勾选或修改时长，不能在这里编辑');
    }
    const pick = (k: string, fallback: unknown) => (Object.prototype.hasOwnProperty.call(input, k) && input[k] !== undefined ? input[k] : fallback);
    const merged = {
      date: pick('date', cur.date),
      line: pick('line', cur.line),
      type: pick('type', cur.type),
      hours: pick('hours', cur.hours),
      note: pick('note', cur.note),
      outcome: pick('outcome', cur.outcome ?? ''),
    };
    const valid = validateWork(merged, now);
    return this.store.update(n, valid) as WorkEntry;
  }
}
