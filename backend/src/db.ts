import Database from 'better-sqlite3';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CreatorMetric, NotePerformance } from './types';
import { createProductivityRepos, migrateProductivityV2 } from './productivitySchema';
import { ensureProductivityV3 } from './productivitySchemaV3';
import { ensureProductivityV31 } from './productivitySchemaV31';
import { ensureProductivityV4 } from './productivitySchemaV4';
import { ensurePrivateDir, ensurePrivateFile } from './config/filePermissions';
import { publicSettings as projectPublicSettings } from './config/settingsPolicy';
import { resolveDataDir } from './config/dataDir';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = resolveDataDir(process.env, __dirname);
export const DB_PATH = DATA_DIR + '/workbench.db';

ensurePrivateDir(DATA_DIR);

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
ensurePrivateFile(DB_PATH);
ensurePrivateFile(DB_PATH + '-wal');
ensurePrivateFile(DB_PATH + '-shm');

// ===== Schema 初始化 =====
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    source_path TEXT NOT NULL,
    cluster TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'medium',
    reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS xhs_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_key TEXT NOT NULL DEFAULT '',
    synced_at TEXT NOT NULL,
    profile_json TEXT,
    metrics_json TEXT NOT NULL,
    notes_json TEXT NOT NULL,
    source TEXT NOT NULL,
    message TEXT
  );

  CREATE TABLE IF NOT EXISTS xhs_note_details (
    account_key TEXT NOT NULL,
    note_id TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    detail_json TEXT NOT NULL,
    source TEXT NOT NULL,
    message TEXT,
    PRIMARY KEY (account_key, note_id)
  );

  CREATE TABLE IF NOT EXISTS xhs_accounts (
    account_key TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    public_profile_url TEXT,
    creator_center_url TEXT,
    verification_status TEXT NOT NULL DEFAULT 'unknown',
    verified_at TEXT,
    last_sync_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 0
  );

`);

// ===== 兼容迁移：为旧库 xhs_snapshots 补 periods_json 列 =====
{
  const cols = db.prepare(`PRAGMA table_info(xhs_snapshots)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === 'periods_json')) {
    db.exec(`ALTER TABLE xhs_snapshots ADD COLUMN periods_json TEXT`);
  }
  // account_key 列兼容迁移
  if (!cols.some((c) => c.name === 'account_key')) {
    db.exec(`ALTER TABLE xhs_snapshots ADD COLUMN account_key TEXT NOT NULL DEFAULT ''`);
  }
}

// ===== 重建 xhs_note_details 为 (account_key, note_id) 复合主键 =====
// 旧表主键为 note_id 单列。表已以新 schema 创建时会被 IF NOT EXISTS 跳过，此处仅当旧结构存在时重建。
{
  // 检查旧表是否存在且仍为旧主键结构（没有 account_key 列）
  const detailCols = db.prepare(`PRAGMA table_info(xhs_note_details)`).all() as { name: string }[];
  if (detailCols.length > 0 && !detailCols.some((c) => c.name === 'account_key')) {
    db.exec(`
      CREATE TABLE xhs_note_details_v120_old (
        note_id TEXT PRIMARY KEY,
        fetched_at TEXT NOT NULL,
        detail_json TEXT NOT NULL,
        source TEXT NOT NULL,
        message TEXT
      );
      INSERT INTO xhs_note_details_v120_old (note_id, fetched_at, detail_json, source, message)
        SELECT note_id, fetched_at, detail_json, source, message FROM xhs_note_details;
      DROP TABLE xhs_note_details;
      CREATE TABLE xhs_note_details (
        account_key TEXT NOT NULL,
        note_id TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        detail_json TEXT NOT NULL,
        source TEXT NOT NULL,
        message TEXT,
        PRIMARY KEY (account_key, note_id)
      );
      DROP TABLE xhs_note_details_v120_old;
    `);
  }
}

// ===== 旧数据归属账户迁移（事务） =====
// 旧快照与旧笔记详情无 account_key，统一归入 legacy:unscoped-account。
// 仅迁移到尚未归属到任何 account_key 的行，避免重复。绝不删除旧数据。
const LEGACY_ACCOUNT_KEY = 'legacy:unscoped-account';
{
  const snapCols = db.prepare(`PRAGMA table_info(xhs_snapshots)`).all() as { name: string }[];
  const hasAccKey = snapCols.some((c) => c.name === 'account_key');
  if (hasAccKey) {
    const migrate = db.transaction(() => {
      // 快照：account_key 为空的旧行 → legacy
      db.prepare(
        `UPDATE xhs_snapshots SET account_key = ? WHERE account_key = '' OR account_key IS NULL`
      ).run(LEGACY_ACCOUNT_KEY);
    });
    migrate();
  }
  // 笔记详情：account_key 字段新增后旧行会带空字符串（若迁移前曾 ALTER 添加过），
  // 但我们的重建已把 account_key 设为 NOT NULL，旧数据在重建时已丢弃。
  // 若存在 account_key 为空的行（例如 ALTER 路径），归入 legacy。
  const detailCols = db.prepare(`PRAGMA table_info(xhs_note_details)`).all() as { name: string }[];
  if (detailCols.some((c) => c.name === 'account_key')) {
    db.prepare(
      `UPDATE xhs_note_details SET account_key = ? WHERE account_key = '' OR account_key IS NULL`
    ).run(LEGACY_ACCOUNT_KEY);
  }
}

// ===== 索引 =====
{
  const idx = db.prepare(`PRAGMA index_list(xhs_snapshots)`).all() as { name: string }[];
  if (!idx.some((i) => i.name === 'idx_xhs_snapshots_account_synced')) {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_xhs_snapshots_account_synced ON xhs_snapshots (account_key, synced_at)`);
  }
  const dIdx = db.prepare(`PRAGMA index_list(xhs_note_details)`).all() as { name: string }[];
  if (!dIdx.some((i) => i.name === 'idx_xhs_note_details_account')) {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_xhs_note_details_account ON xhs_note_details (account_key, note_id)`);
  }
}

// ===== 账号常量（V1.2 目标账号）=====
export const TARGET_ACCOUNT_KEY = process.env.XHS_ACCOUNT_KEY || '000000000000000000000001';
export const TARGET_ACCOUNT = {
  accountKey: TARGET_ACCOUNT_KEY,
  displayName: process.env.XHS_DISPLAY_NAME || '请配置创作者账号',
  publicUserId: TARGET_ACCOUNT_KEY,
  publicProfileUrl: `https://www.xiaohongshu.com/user/profile/${TARGET_ACCOUNT_KEY}`,
  creatorCenterUrl: 'https://creator.xiaohongshu.com/new/home',
};

// ===== 设置 =====
const DEFAULT_SETTINGS = {
  refreshMinutes: 30,
  privacyNotice:
    '本工作台在本机运行，数据保存在本机 SQLite，后端只监听 127.0.0.1。小红书、公众号、知识星球等平台的数据，只通过你本机已登录的 Chrome（CDP）以只读方式读取你自己账号的后台，不发布、不修改。除此之外会联网的有：你配置的 Notion 数据库（只读）；你授权的飞书只读连接；天气与城市标签（可关闭）；以及你显式开启的 AI 分析，此时经过脱敏与裁剪的内容才会发送给 DeepSeek，不发送原始正文或聊天记录。你接入的本机 AI 助手（OpenClaw、WorkBuddy、Claude Code 等）通过令牌接口读写本机数据，它们读到的内容会不会继续发给各自的模型服务，取决于助手自身的设置。详见 PRIVACY.md。',
  autoScheduleEnabled: false,
  autoCompleteEnabled: false,
  feishuEnabled: false,
  feishuChatAllowlist: [] as string[],
  feishuP2pEnabled: false,
  feishuAllowAll: false,
  timezone: 'Asia/Shanghai',
  workDays: [1, 2, 3, 4, 5],
  workStart: '09:30',
  workEnd: '18:30',
  lunchStart: '12:00',
  lunchEnd: '13:30',
  bufferMinutes: 15,
  minBlockMinutes: 45,
  maxBlockMinutes: 120,
  idleReserveRatio: 0.2,
  aiAnalysisEnabled: false,
  aiPlanningConsent: false,
  aiAutoSyncEnabled: false,
  blockAllDayHolidays: false,
};

export function getSettings(): Record<string, unknown> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    try {
      out[r.key] = JSON.parse(r.value);
    } catch {
      out[r.key] = r.value;
    }
  }
  return out;
}

export function publicSettings(): Record<string, unknown> {
  return projectPublicSettings(getSettings(), DEFAULT_SETTINGS);
}

export function updateSettings(patch: Record<string, unknown>): Record<string, unknown> {
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(patch)) {
    stmt.run(k, JSON.stringify(v));
  }
  return getSettings();
}

// ===== 待办 =====
export function insertTodos(items: Omit<TodoRow, 'id'>[]): void {
  const stmt = db.prepare(
    `INSERT INTO todos (title, source_path, cluster, priority, reason, status, created_at, updated_at)
     VALUES (@title, @source_path, @cluster, @priority, @reason, @status, @created_at, @updated_at)`
  );
  const tx = db.transaction((list: Omit<TodoRow, 'id'>[]) => {
    for (const t of list) stmt.run(t);
  });
  tx(items);
}

export function getTodos(): TodoRow[] {
  return db
    .prepare(
      `SELECT * FROM todos ORDER BY
         CASE status WHEN 'pending' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END,
         CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
         id DESC`
    )
    .all() as TodoRow[];
}

export function getTodo(id: number): TodoRow | undefined {
  return db.prepare('SELECT * FROM todos WHERE id = ?').get(id) as TodoRow | undefined;
}

export function updateTodo(id: number, patch: Partial<TodoRow>): TodoRow | undefined {
  const existing = getTodo(id);
  if (!existing) return undefined;
  const merged = { ...existing, ...patch, updated_at: new Date().toISOString() };
  db.prepare(
    `UPDATE todos SET title=@title, source_path=@source_path, cluster=@cluster, priority=@priority,
     reason=@reason, status=@status, updated_at=@updated_at,
     source_type=@source_type, source_external_id=@source_external_id, source_fingerprint=@source_fingerprint,
     lifecycle_status=@lifecycle_status, due_at=@due_at, estimated_minutes=@estimated_minutes,
     planned_start_at=@planned_start_at, planned_end_at=@planned_end_at,
     calendar_event_id=@calendar_event_id, calendar_sync_status=@calendar_sync_status,
     completion_confidence=@completion_confidence, completed_at=@completed_at,
     completion_source=@completion_source, last_seen_at=@last_seen_at,
     origin_mode=@origin_mode, source_status=@source_status, source_freshness=@source_freshness,
     visibility=@visibility, source_readonly=@source_readonly, user_edited_at=@user_edited_at,
     archived_at=@archived_at, archive_reason=@archive_reason
     WHERE id=@id`
  ).run({
    ...merged,
    origin_mode: merged.origin_mode ?? 'legacy',
    source_status: merged.source_status ?? 'open',
    source_freshness: merged.source_freshness ?? 'unknown',
    visibility: merged.visibility ?? 'visible',
    source_readonly: merged.source_readonly ?? 0,
    user_edited_at: merged.user_edited_at ?? null,
    archived_at: merged.archived_at ?? null,
    archive_reason: merged.archive_reason ?? null,
  });
  return getTodo(id);
}

export function clearPendingTodos(): void {
  // 删除所有"待确认"候选，重新扫描时重建（已确认/已忽略的保留，避免重复出现）
  db.prepare(`DELETE FROM todos WHERE status = 'pending'`).run();
}

// 删除重复候选：同一 source_path + 标题 + 待确认状态
export function dedupePendingTodos(): void {
  db.prepare(
    `DELETE FROM todos WHERE status='pending' AND id NOT IN (
       SELECT MIN(id) FROM todos WHERE status='pending' GROUP BY source_path, title
     )`
  ).run();
}

// ===== 小红书快照 =====
export function saveXhsSnapshot(snap: {
  account_key: string;
  synced_at: string;
  profile_json: string | null;
  metrics: CreatorMetric[];
  notes: NotePerformance[];
  periods: Record<string, { period: string; metrics: CreatorMetric[] }>;
  source: string;
  message?: string | null;
}): number {
  const info = db
    .prepare(
      `INSERT INTO xhs_snapshots (account_key, synced_at, profile_json, metrics_json, notes_json, source, message, periods_json)
       VALUES (@account_key, @synced_at, @profile_json, @metrics_json, @notes_json, @source, @message, @periods_json)`
    )
    .run({
      account_key: snap.account_key,
      synced_at: snap.synced_at,
      profile_json: snap.profile_json,
      metrics_json: JSON.stringify(snap.metrics),
      notes_json: JSON.stringify(snap.notes),
      source: snap.source,
      message: snap.message ?? null,
      periods_json: JSON.stringify(snap.periods),
    });
  // 更新账号 last_sync_at
  try {
    db.prepare(`UPDATE xhs_accounts SET last_sync_at = @synced_at WHERE account_key = @account_key AND (@synced_at IS NULL OR last_sync_at IS NULL OR last_sync_at < @synced_at)`)
      .run({ synced_at: snap.synced_at, account_key: snap.account_key });
  } catch {
    // 账号行可能尚未插入（首次同步），忽略
  }
  return Number(info.lastInsertRowid);
}

export function getLatestXhsSnapshot(accountKey: string): XhsSnapshotRow | undefined {
  return db
    .prepare('SELECT * FROM xhs_snapshots WHERE account_key = ? ORDER BY id DESC LIMIT 1')
    .get(accountKey) as XhsSnapshotRow | undefined;
}

export function getLatestXhsSnapshotAny(): XhsSnapshotRow | undefined {
  return db
    .prepare('SELECT * FROM xhs_snapshots ORDER BY id DESC LIMIT 1')
    .get() as XhsSnapshotRow | undefined;
}

// 兼容迁移：旧快照只有单组 metrics 时，视为 seven
export function resolveSnapshotPeriods(row: XhsSnapshotRow): {
  synced_at: string;
  source: string;
  profile_json: string | null;
  notes_json: string;
  message: string | null;
  periods: Record<string, { period: string; metrics: CreatorMetric[] }>;
} {
  const profile_json = row.profile_json;
  const notes_json = row.notes_json;
  const message = row.message;

  if (row.periods_json && row.periods_json.trim()) {
    try {
      const parsed = JSON.parse(row.periods_json);
      return { synced_at: row.synced_at, source: row.source, profile_json, notes_json, message, periods: parsed };
    } catch {
      // fallthrough to legacy
    }
  }

  // 旧快照：单组 metrics_json 视为 seven
  const legacyMetrics: CreatorMetric[] = JSON.parse(row.metrics_json || '[]');
  return {
    synced_at: row.synced_at,
    source: row.source,
    profile_json,
    notes_json,
    message,
    periods: {
      seven: { period: 'seven', metrics: legacyMetrics },
    },
  };
}

// ===== 单篇笔记详情缓存 =====
export interface NoteDetailRow {
  account_key: string;
  note_id: string;
  fetched_at: string;
  detail_json: string;
  source: string;
  message: string | null;
}

export function saveNoteDetail(detail: {
  account_key: string;
  note_id: string;
  fetched_at: string;
  detail_json: string;
  source: string;
  message?: string | null;
}): void {
  db.prepare(
    `INSERT OR REPLACE INTO xhs_note_details (account_key, note_id, fetched_at, detail_json, source, message)
     VALUES (@account_key, @note_id, @fetched_at, @detail_json, @source, @message)`
  ).run({
    account_key: detail.account_key,
    note_id: detail.note_id,
    fetched_at: detail.fetched_at,
    detail_json: detail.detail_json,
    source: detail.source,
    message: detail.message ?? null,
  });
}

export function getNoteDetail(accountKey: string, noteId: string): NoteDetailRow | undefined {
  return db
    .prepare('SELECT * FROM xhs_note_details WHERE account_key = ? AND note_id = ?')
    .get(accountKey, noteId) as NoteDetailRow | undefined;
}

export function isNoteDetailFresh(fetchedAt: string, ttlMs = 12 * 60 * 60 * 1000): boolean {
  return Date.now() - new Date(fetchedAt).getTime() < ttlMs;
}

// ===== 账号信息（V1.2）=====
export interface AccountRow {
  account_key: string;
  display_name: string;
  public_profile_url: string | null;
  creator_center_url: string | null;
  verification_status: string;
  verified_at: string | null;
  last_sync_at: string | null;
  is_active: number;
}

export function upsertAccount(a: {
  account_key: string;
  display_name: string;
  public_profile_url?: string | null;
  creator_center_url?: string | null;
  verification_status?: string;
  verified_at?: string | null;
  is_active?: number;
}): void {
  db.prepare(
    `INSERT INTO xhs_accounts (account_key, display_name, public_profile_url, creator_center_url, verification_status, verified_at, last_sync_at, is_active)
     VALUES (@account_key, @display_name, @public_profile_url, @creator_center_url, @verification_status, @verified_at, NULL, @is_active)
     ON CONFLICT(account_key) DO UPDATE SET
       display_name=excluded.display_name,
       public_profile_url=excluded.public_profile_url,
       creator_center_url=excluded.creator_center_url,
       verification_status=excluded.verification_status,
       verified_at=excluded.verified_at,
       is_active=excluded.is_active`
  ).run({
    account_key: a.account_key,
    display_name: a.display_name,
    public_profile_url: a.public_profile_url ?? null,
    creator_center_url: a.creator_center_url ?? null,
    verification_status: a.verification_status ?? 'unknown',
    verified_at: a.verified_at ?? null,
    is_active: a.is_active ?? 0,
  });
}

export function getAccount(accountKey: string): AccountRow | undefined {
  return db
    .prepare('SELECT * FROM xhs_accounts WHERE account_key = ?')
    .get(accountKey) as AccountRow | undefined;
}

export function setAccountActive(accountKey: string): void {
  db.prepare('UPDATE xhs_accounts SET is_active = 1 WHERE account_key = ?').run(accountKey);
  db.prepare('UPDATE xhs_accounts SET is_active = 0 WHERE account_key != ?').run(accountKey);
}

export function noteIdBelongsToAccount(accountKey: string, noteId: string): boolean {
  // 校验 note_id 是否属于当前账号的笔记集合（从最新快照的 notes_json 中查）
  const snap = getLatestXhsSnapshot(accountKey);
  if (!snap) return false;
  try {
    const notes = JSON.parse(snap.notes_json || '[]') as { id: string }[];
    return notes.some((n) => n.id === noteId);
  } catch {
    return false;
  }
}

// 类型
export interface TodoRow {
  id: number;
  title: string;
  source_path: string;
  cluster: string;
  priority: string;
  reason: string;
  status: string;
  created_at: string;
  updated_at: string;
  source_type?: string;
  source_external_id?: string | null;
  source_fingerprint?: string | null;
  lifecycle_status?: string;
  due_at?: string | null;
  estimated_minutes?: number | null;
  planned_start_at?: string | null;
  planned_end_at?: string | null;
  calendar_event_id?: string | null;
  calendar_sync_status?: string | null;
  completion_confidence?: number | null;
  completed_at?: string | null;
  completion_source?: string | null;
  last_seen_at?: string | null;
  origin_mode?: string;
  source_status?: string;
  source_freshness?: string;
  consecutive_missing_count?: number;
  last_full_seen_at?: string | null;
  inference_confidence?: number | null;
  inference_reason_code?: string | null;
  ai_analysis_id?: number | null;
  action_identity?: string | null;
  action_owner?: string | null;
  source_readonly?: number;
  user_edited_at?: string | null;
  visibility?: string;
  archived_at?: string | null;
  archive_reason?: string | null;
  source_scope?: string | null;
  source_occurred_at?: string | null;
}

export interface XhsSnapshotRow {
  id: number;
  account_key: string;
  synced_at: string;
  profile_json: string | null;
  metrics_json: string;
  notes_json: string;
  source: string;
  message: string | null;
  periods_json: string | null;
}

migrateProductivityV2(db);
ensureProductivityV3(db, {
  skipBackup: Boolean(process.env.VITEST || process.env.NODE_ENV === 'test'),
  backupPath: process.env.VITEST || process.env.NODE_ENV === 'test' ? undefined : DB_PATH + '.v3-pre.bak',
});
ensureProductivityV31(db, {
  skipBackup: Boolean(process.env.VITEST || process.env.NODE_ENV === 'test'),
  dbPath: DB_PATH,
});
ensureProductivityV4(db);
export const productivity = createProductivityRepos(db);

export default db;
