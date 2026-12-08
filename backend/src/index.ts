import './bootstrapEnv';
import express from 'express';
import cors from 'cors';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getSettings,
  publicSettings,
  updateSettings,
  getTodos,
  updateTodo,
  productivity,
  saveXhsSnapshot,
  getLatestXhsSnapshot,
  getLatestXhsSnapshotAny,
  resolveSnapshotPeriods,
  saveNoteDetail,
  getNoteDetail,
  isNoteDetailFresh,
  upsertAccount,
  getAccount,
  setAccountActive,
  noteIdBelongsToAccount,
  TARGET_ACCOUNT_KEY,
  TARGET_ACCOUNT,
  getTodo,
} from './db';
import type { XhsSnapshotRow, NoteDetailRow, AccountRow } from './db';
import { registerProductivityRoutes } from './productivityRoutes';
import { registerPlugins } from './plugins';
import { registerIntegrationRoutes } from './integrations';
import { registerNotionRoutes } from './notionRoutes';
import { registerProductRoutes } from './productRoutes';
import { registerMetricsRoutes } from './metricsRoutes';
import { registerTasksRoutes } from './tasksRoutes';
import { registerWorkLogRoutes } from './workLogRoutes';
import { registerCheckinRoutes } from './checkinRoutes';
import { registerAgentRoutes } from './agentRoutes';
import { registerPlanRoutes } from './planRoutes';
import { registerReviewRoutes } from './reviewRoutes';
import { registerContentRoutes } from './contentRoutes';
import { registerIncomeRoutes } from './incomeRoutes';
import { registerCeoRoutes } from './ceoRoutes';
import { TaskStatusLog, WorkMixService } from './services/workMix';
import { defaultNotionConfig as defaultNotionTaskConfig } from './services/notionPipeline';
import { defaultPortfolioConfig as defaultTaskPortfolioConfig, fetchTasks as fetchNotionTasks } from './services/productPortfolio';
import { registerProjectsRoutes } from './projectsRoutes';
import { CollectGate } from './services/collectGate';
import { mapTodoRow } from './services/productivitySync';
import { queryTodayTodos } from './services/todayTodos';
import { dispatchTodoAction, rowToTransitionState } from './services/todoTransitions';
import { ProductivityError, PRODUCTIVITY_ERROR_CODES } from './connectors/errors';
import { startProductivityScheduler } from './productivityScheduler';
import { createWeatherClient } from './services/weatherService';
import { createLocationLabelResolver } from './services/locationLabelService';
import {
  fetchLiveXhs,
  fetchNoteDetail,
  isValidNoteId,
  verifyAccountIdentity,
  fetchWhoami,
  fetchPublicUserNotes,
  XhsCollectError,
} from './xhsCreator';
import { demoProfile, demoMetrics, demoNotes } from './demo';
import type { CreatorNoteDetail } from './types';
import { workbenchRuntimeStamp } from './services/runtimeStamp';
import { corsOriginDelegate, BIND_HOST } from './http/localCors';
import { assertSettingsPatch, SettingsPolicyError } from './config/settingsPolicy';

const app = express();
app.use(cors({ origin: corsOriginDelegate }));
app.use(express.json({ limit: '2mb' }));

const PORT = Number(process.env.PORT || 3456);

// ===== 健康检查 =====
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString(), ...workbenchRuntimeStamp() });
});

// ===== 设置 =====
app.get('/api/settings', (_req, res) => {
  res.json(publicSettings());
});

app.patch('/api/settings', (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const patch = assertSettingsPatch(body);
    if (patch.aiAnalysisEnabled === true && getSettings().aiAnalysisEnabled !== true) {
      if (body.confirmAiUpload !== true) {
        return res.status(400).json({
          code: 'SETTINGS_REJECTED',
          message: '首次开启 AI 分析需要 confirmAiUpload=true。仅飞书脱敏片段会发送给 AI 服务，原始聊天记录不会上传。',
        });
      }
    }
    if (patch.aiPlanningConsent === true && getSettings().aiPlanningConsent !== true) {
      if (body.confirmAiPlanningUpload !== true) {
        return res.status(400).json({
          code: 'SETTINGS_REJECTED',
          message: '首次使用 AI 今日规划需要确认：只上传固化工作画像、今天的脱敏事项标题与固定忙碌时间，不上传原始文件路径、正文或聊天记录。',
        });
      }
      if (patch.aiAnalysisEnabled !== true && getSettings().aiAnalysisEnabled !== true) {
        return res.status(400).json({
          code: 'SETTINGS_REJECTED',
          message: '使用 AI 今日规划前需要开启 AI 分析。',
        });
      }
    }
    updateSettings(patch);
    res.json(publicSettings());
  } catch (e) {
    if (e instanceof SettingsPolicyError) {
      return res.status(400).json({ code: e.code, message: e.message });
    }
    throw e;
  }
});

// ===== 待办 =====
app.get('/api/todos/today', (req, res) => {
  const raw = req.query.limit;
  const parsed = raw == null || raw === '' ? undefined : Number(raw);
  const limit = parsed != null && Number.isFinite(parsed) && parsed > 0 ? Math.min(500, Math.floor(parsed)) : undefined;
  res.json(queryTodayTodos({ limit }));
});

app.get('/api/todos', (_req, res) => {
  const rows = getTodos();
  const counts = productivity.getEvidenceCounts(rows.map((r) => r.id));
  res.json(rows.map((r) => ({ ...mapTodoRow(r), evidenceCount: counts.get(r.id) ?? 0 })));
});

app.post('/api/todos/:id/confirm', (req, res) => {
  try {
    const existing = getTodo(Number(req.params.id));
    if (!existing) return res.status(404).json({ code: 'NOT_FOUND', message: '待办不存在' });
    const next = dispatchTodoAction(rowToTransitionState(existing as unknown as Record<string, unknown>), 'confirm');
    const t = updateTodo(existing.id, next);
    res.json(mapTodoRow(t || existing));
  } catch (e) {
    if (e instanceof ProductivityError) return res.status(e.httpStatus).json({ code: e.code, message: e.message });
    res.status(500).json({ code: 'INTERNAL_ERROR', message: '操作失败' });
  }
});

app.post('/api/todos/:id/ignore', (req, res) => {
  try {
    const existing = getTodo(Number(req.params.id));
    if (!existing) return res.status(404).json({ code: 'NOT_FOUND', message: '待办不存在' });
    const next = dispatchTodoAction(rowToTransitionState(existing as unknown as Record<string, unknown>), 'ignore');
    const t = updateTodo(existing.id, next);
    res.json(mapTodoRow(t || existing));
  } catch (e) {
    if (e instanceof ProductivityError) return res.status(e.httpStatus).json({ code: e.code, message: e.message });
    res.status(500).json({ code: 'INTERNAL_ERROR', message: '操作失败' });
  }
});

app.patch('/api/todos/:id', (req, res) => {
  try {
    const existing = getTodo(Number(req.params.id));
    if (!existing) return res.status(404).json({ code: 'NOT_FOUND', message: '待办不存在' });
    const { title, estimatedMinutes, dueAt, visibility } = req.body;
    if (visibility === 'hidden_local' || visibility === 'visible') {
      const next = dispatchTodoAction(rowToTransitionState(existing as unknown as Record<string, unknown>), visibility === 'hidden_local' ? 'hide' : 'unhide');
      const t = updateTodo(existing.id, next);
      return res.json(mapTodoRow(t || existing));
    }
    const next = dispatchTodoAction(rowToTransitionState(existing as unknown as Record<string, unknown>), 'edit', {
      title,
      estimated_minutes: estimatedMinutes !== undefined ? Number(estimatedMinutes) : undefined,
      due_at: dueAt === undefined ? undefined : dueAt,
    });
    const t = updateTodo(existing.id, next);
    res.json(mapTodoRow(t || existing));
  } catch (e) {
    if (e instanceof ProductivityError) return res.status(e.httpStatus).json({ code: e.code, message: e.message });
    res.status(500).json({ code: 'INTERNAL_ERROR', message: '操作失败' });
  }
});

// ===== 小红书账号（V1.2）=====
const isDemoMode = () => process.env.WORKBENCH_DEMO_MODE === 'true';

// 校验 period 参数，默认 seven
function parsePeriod(q: string | undefined): 'seven' | 'thirty' {
  return q === 'thirty' ? 'thirty' : 'seven';
}

// 从快照行组装完整快照（含 periods + 兼容迁移 + account 信息）
function rowToSnapshot(row: XhsSnapshotRow) {
  const resolved = resolveSnapshotPeriods(row);
  const account = getAccount(TARGET_ACCOUNT_KEY);
  return {
    id: row.id,
    accountKey: row.account_key,
    syncedAt: row.synced_at,
    profile: resolved.profile_json ? JSON.parse(resolved.profile_json) : null,
    notes: JSON.parse(resolved.notes_json || '[]'),
    periods: resolved.periods,
    source: resolved.source,
    message: resolved.message,
    account: accountInfoPayload(account),
  };
}

// 组装 account 信息块
function accountInfoPayload(account: AccountRow | undefined) {
  return {
    accountKey: TARGET_ACCOUNT_KEY,
    displayName: account?.display_name ?? TARGET_ACCOUNT.displayName,
    publicProfileUrl: account?.public_profile_url ?? TARGET_ACCOUNT.publicProfileUrl,
    creatorCenterUrl: TARGET_ACCOUNT.creatorCenterUrl,
    verificationStatus: account?.verification_status ?? 'unknown',
    verifiedAt: account?.verified_at ?? null,
    lastSyncAt: account?.last_sync_at ?? null,
  };
}

// 当前账号的预期信息
function expectedAccountPayload() {
  return {
    displayName: TARGET_ACCOUNT.displayName,
    publicUserId: TARGET_ACCOUNT.publicUserId,
    publicProfileUrl: TARGET_ACCOUNT.publicProfileUrl,
    creatorCenterUrl: TARGET_ACCOUNT.creatorCenterUrl,
  };
}

// GET /api/xhs/account
// 返回当前绑定账号信息 + 采集用 Chrome 的实时登录态（结果缓存 10 分钟，避免反复打开标签页）
app.get('/api/xhs/account', async (_req, res) => {
  const account = getAccount(TARGET_ACCOUNT_KEY) as AccountRow | undefined;
  const base = accountInfoPayload(account);

  // 探测采集用 Chrome 当前登录的小红书账号
  let verificationStatus = account?.verification_status ?? 'unknown';
  let loginDisplayName: string | null = null;
  let followers: number | null = null;
  let notesCount = 0;
  let message = '';
  try {
    const v = await verifyAccountIdentity({
      targetDisplayName: TARGET_ACCOUNT.displayName,
      targetPublicUserId: TARGET_ACCOUNT.publicUserId,
      maxAgeMs: 10 * 60_000,
    });
    verificationStatus = v.status;
    loginDisplayName = v.displayName ?? null;
    followers = v.loginFollowers ?? null;
    notesCount = v.creatorNotesCount ?? 0;
    message = v.message ?? '';
    // 同步 upsert 到账号表
    upsertAccount({
      account_key: TARGET_ACCOUNT_KEY,
      display_name: TARGET_ACCOUNT.displayName,
      public_profile_url: TARGET_ACCOUNT.publicProfileUrl,
      creator_center_url: TARGET_ACCOUNT.creatorCenterUrl,
      verification_status: v.status,
      verified_at: v.ok ? new Date().toISOString() : account?.verified_at ?? null,
      is_active: 1,
    });
  } catch (e) {
    verificationStatus = 'unconnected';
    message = `无法探测登录态：${(e as Error).message}`;
  }

  res.json({
    accountKey: TARGET_ACCOUNT_KEY,
    displayName: TARGET_ACCOUNT.displayName,
    publicProfileUrl: TARGET_ACCOUNT.publicProfileUrl,
    creatorCenterUrl: TARGET_ACCOUNT.creatorCenterUrl,
    expected: expectedAccountPayload(),
    verificationStatus,
    verifiedAt: account?.verified_at ?? null,
    lastSyncAt: account?.last_sync_at ?? null,
    loginDisplayName,
    followers,
    notesCount,
    message,
  });
});

// POST /api/xhs/account/verify-sync
// 验证账号 + 触发一次真实同步；仅当验证通过才写入新账号快照
app.post('/api/xhs/account/verify-sync', async (_req, res) => {
  const now = new Date().toISOString();
  // 1. 账号身份验证
  let v;
  try {
    v = await verifyAccountIdentity({
      targetDisplayName: TARGET_ACCOUNT.displayName,
      targetPublicUserId: TARGET_ACCOUNT.publicUserId,
    });
  } catch (e) {
    return res.status(200).json({
      ok: false,
      verificationStatus: 'unconnected',
      accountKey: TARGET_ACCOUNT_KEY,
      displayName: TARGET_ACCOUNT.displayName,
      verifiedAt: now,
      message: `账号探测失败：${(e as Error).message}`,
    });
  }

  // 2. 验证不通过 → 409 ACCOUNT_MISMATCH，不写快照，不使用其他账号历史回退
  if (!v.ok || v.status !== 'verified') {
    upsertAccount({
      account_key: TARGET_ACCOUNT_KEY,
      display_name: TARGET_ACCOUNT.displayName,
      public_profile_url: TARGET_ACCOUNT.publicProfileUrl,
      creator_center_url: TARGET_ACCOUNT.creatorCenterUrl,
      verification_status: v.status === 'unconnected' ? 'unconnected' : 'mismatch',
      verified_at: null,
      is_active: 1,
    });
    return res.status(409).json({
      ok: false,
      code: 'ACCOUNT_MISMATCH',
      verificationStatus: v.status,
      accountKey: TARGET_ACCOUNT_KEY,
      displayName: TARGET_ACCOUNT.displayName,
      verifiedAt: now,
      message: v.message,
      loginDisplayName: v.displayName ?? null,
    });
  }

  // 3. 验证通过，标记账号有效
  setAccountActive(TARGET_ACCOUNT_KEY);
  upsertAccount({
    account_key: TARGET_ACCOUNT_KEY,
    display_name: TARGET_ACCOUNT.displayName,
    public_profile_url: TARGET_ACCOUNT.publicProfileUrl,
    creator_center_url: TARGET_ACCOUNT.creatorCenterUrl,
    verification_status: 'verified',
    verified_at: now,
    is_active: 1,
  });

  // 4. 真实同步（仅 target 账号）
  try {
    const data = await fetchLiveXhs();
    const id = saveXhsSnapshot({
      account_key: TARGET_ACCOUNT_KEY,
      synced_at: now,
      profile_json: data.profile ? JSON.stringify(data.profile) : null,
      metrics: data.periods.seven.metrics,
      notes: data.notes,
      periods: data.periods,
      source: 'live',
      message: '实时同步成功（已验证账号）',
    });
    return res.json({
      ok: true,
      verificationStatus: 'verified',
      accountKey: TARGET_ACCOUNT_KEY,
      displayName: TARGET_ACCOUNT.displayName,
      followers: data.profile?.followers ?? null,
      notesCount: data.notes.length,
      verifiedAt: now,
      snapshot: {
        id,
        accountKey: TARGET_ACCOUNT_KEY,
        syncedAt: now,
        profile: data.profile,
        notes: data.notes,
        periods: data.periods,
        source: 'live',
        message: '实时同步成功（已验证账号）',
      },
      message: '账号验证通过且同步成功。',
    });
  } catch (e) {
    const err = e as XhsCollectError;
    // 仅允许返回当前 account_key 的 stale 快照；无则 error 空状态，绝不写 demo
    const lastLive = getLatestXhsSnapshot(TARGET_ACCOUNT_KEY);
    if (lastLive && lastLive.source === 'live') {
      const resolved = resolveSnapshotPeriods(lastLive);
      return res.json({
        ok: false,
        verificationStatus: 'verified',
        accountKey: TARGET_ACCOUNT_KEY,
        displayName: TARGET_ACCOUNT.displayName,
        followers: lastLive.profile_json ? JSON.parse(lastLive.profile_json).followers ?? null : null,
        notesCount: JSON.parse(lastLive.notes_json || '[]').length,
        verifiedAt: now,
        snapshot: {
          id: lastLive.id,
          accountKey: TARGET_ACCOUNT_KEY,
          syncedAt: lastLive.synced_at,
          profile: resolved.profile_json ? JSON.parse(resolved.profile_json) : null,
          notes: JSON.parse(resolved.notes_json || '[]'),
          periods: resolved.periods,
          source: 'stale',
          message: `实时同步不可用（${err.code}）：${err.message}。已展示本次验证账号上次真实数据（${lastLive.synced_at}）。`,
        },
        message: `账号已验证，但同步失败。已展示当前账号上次数据。`,
      });
    }
    return res.json({
      ok: false,
      verificationStatus: 'verified',
      accountKey: TARGET_ACCOUNT_KEY,
      displayName: TARGET_ACCOUNT.displayName,
      verifiedAt: now,
      snapshot: null,
      message: `账号已验证，但同步失败：${err.message}。当前账号暂无历史数据。`,
    });
  }
});

// GET /api/xhs/snapshot?period=seven|thirty
// 仅返回当前 target 账号的快照，禁止全库最后一条（防止串号）
app.get('/api/xhs/snapshot', (req, res) => {
  const period = parsePeriod(req.query.period as string | undefined);
  const row = getLatestXhsSnapshot(TARGET_ACCOUNT_KEY);
  if (!row) return res.json(null);

  const resolved = resolveSnapshotPeriods(row);
  const periodData = resolved.periods[period] ?? resolved.periods.seven;
  if (!periodData) return res.json(null);

  const account = getAccount(TARGET_ACCOUNT_KEY);
  res.json({
    accountKey: row.account_key,
    syncedAt: row.synced_at,
    source: resolved.source,
    period,
    profile: resolved.profile_json ? JSON.parse(resolved.profile_json) : null,
    notes: JSON.parse(resolved.notes_json || '[]'),
    metrics: periodData.metrics,
    message: resolved.message,
    account: accountInfoPayload(account),
  });
});

// POST /api/xhs/sync
// 复杂同步入口：亦做账号验证，失败按当前账号隔离降级
app.post('/api/xhs/sync', async (_req, res) => {
  const now = new Date().toISOString();
  // 先验证账号
  let v;
  try {
    v = await verifyAccountIdentity({
      targetDisplayName: TARGET_ACCOUNT.displayName,
      targetPublicUserId: TARGET_ACCOUNT.publicUserId,
    });
  } catch (e) {
    v = { ok: false, status: 'unconnected', message: `账号探测失败：${(e as Error).message}` } as Awaited<ReturnType<typeof verifyAccountIdentity>>;
  }

  if (!v.ok || v.status !== 'verified') {
    upsertAccount({
      account_key: TARGET_ACCOUNT_KEY,
      display_name: TARGET_ACCOUNT.displayName,
      public_profile_url: TARGET_ACCOUNT.publicProfileUrl,
      creator_center_url: TARGET_ACCOUNT.creatorCenterUrl,
      verification_status: v.status === 'unconnected' ? 'unconnected' : 'mismatch',
      verified_at: null,
      is_active: 1,
    });
    return res.status(409).json({
      id: null,
      accountKey: TARGET_ACCOUNT_KEY,
      syncedAt: now,
      code: 'ACCOUNT_MISMATCH',
      verificationStatus: v.status,
      profile: null,
      notes: [],
      periods: { seven: { period: 'seven', metrics: [] }, thirty: { period: 'thirty', metrics: [] } },
      source: 'error',
      message: v.message || '账号不匹配，已拒绝同步。',
      loginDisplayName: v.displayName ?? null,
    });
  }

  try {
    const data = await fetchLiveXhs();
    const id = saveXhsSnapshot({
      account_key: TARGET_ACCOUNT_KEY,
      synced_at: now,
      profile_json: data.profile ? JSON.stringify(data.profile) : null,
      metrics: data.periods.seven.metrics,
      notes: data.notes,
      periods: data.periods,
      source: 'live',
      message: '实时同步成功',
    });
    setAccountActive(TARGET_ACCOUNT_KEY);
    const account = getAccount(TARGET_ACCOUNT_KEY);
    res.json({
      id,
      accountKey: TARGET_ACCOUNT_KEY,
      syncedAt: now,
      profile: data.profile,
      notes: data.notes,
      periods: data.periods,
      source: 'live',
      message: '实时同步成功',
      account: accountInfoPayload(account),
    });
  } catch (e) {
    const err = e as XhsCollectError;
    // 正式模式：不得写入 demo 数据；仅返回当前账号 stale/error
    if (!isDemoMode()) {
      const lastLive = getLatestXhsSnapshot(TARGET_ACCOUNT_KEY);
      if (lastLive && lastLive.source === 'live') {
        const resolved = resolveSnapshotPeriods(lastLive);
        const account = getAccount(TARGET_ACCOUNT_KEY);
        res.json({
          id: lastLive.id,
          accountKey: lastLive.account_key,
          syncedAt: lastLive.synced_at,
          profile: resolved.profile_json ? JSON.parse(resolved.profile_json) : null,
          notes: JSON.parse(resolved.notes_json || '[]'),
          periods: resolved.periods,
          source: 'stale',
          message: `实时同步不可用（${err.code}）：${err.message}。已展示当前账号上次真实数据（${lastLive.synced_at}）。`,
          account: accountInfoPayload(account),
        });
        return;
      }
      res.status(200).json({
        id: null,
        accountKey: TARGET_ACCOUNT_KEY,
        syncedAt: now,
        profile: null,
        notes: [],
        periods: { seven: { period: 'seven', metrics: [] }, thirty: { period: 'thirty', metrics: [] } },
        source: 'error',
        message: `实时同步不可用（${err.code}）：${err.message}。当前账号暂无历史真实数据可展示。`,
      });
      return;
    }
    // 显式 demo 模式：仅此时才写入演示数据（归入目标账号）
    const id = saveXhsSnapshot({
      account_key: TARGET_ACCOUNT_KEY,
      synced_at: now,
      profile_json: JSON.stringify(demoProfile()),
      metrics: demoMetrics(),
      notes: demoNotes(),
      periods: {
        seven: { period: 'seven', metrics: demoMetrics() },
        thirty: { period: 'thirty', metrics: demoMetrics() },
      },
      source: 'demo',
      message: `演示模式（WORKBENCH_DEMO_MODE=true）：实时同步不可用（${err.code}）。`,
    });
    res.json({
      id,
      accountKey: TARGET_ACCOUNT_KEY,
      syncedAt: now,
      profile: demoProfile(),
      notes: demoNotes(),
      periods: {
        seven: { period: 'seven', metrics: demoMetrics() },
        thirty: { period: 'thirty', metrics: demoMetrics() },
      },
      source: 'demo',
      message: `${err.message}（演示数据，页面已标记）。`,
    });
  }
});

// ===== 单篇笔记详情 =====
function detailToJson(detail: CreatorNoteDetail & { fetchedAt: string; source: 'live' | 'stale' | 'error'; message?: string | null }) {
  return {
    noteId: detail.noteId,
    accountKey: TARGET_ACCOUNT_KEY,
    fetchedAt: detail.fetchedAt,
    source: detail.source,
    message: detail.message ?? undefined,
    rawRows: detail.rawRows,
    title: detail.title,
    publishedAt: detail.publishedAt,
    basic: detail.basic,
    engagement: detail.engagement,
    dailyTrends: detail.dailyTrends,
    hourlyTrends: detail.hourlyTrends,
    trafficSources: detail.trafficSources,
    audience: detail.audience,
  };
}

// GET /api/xhs/notes/:noteId/detail
app.get('/api/xhs/notes/:noteId/detail', (req, res) => {
  const noteId = req.params.noteId;
  if (!isValidNoteId(noteId)) {
    return res.status(400).json({ error: '非法的笔记 ID' });
  }
  // 校验 note_id 属于当前账号的笔记集合（防串号）
  if (!noteIdBelongsToAccount(TARGET_ACCOUNT_KEY, noteId)) {
    return res.status(404).json({ error: '该笔记不属于当前账号', code: 'NOTE_NOT_FOUND' });
  }
  const cached = getNoteDetail(TARGET_ACCOUNT_KEY, noteId);
  if (cached) {
    if (isNoteDetailFresh(cached.fetched_at)) {
      return res.json({
        ...detailToJson({
          noteId: cached.note_id,
          fetchedAt: cached.fetched_at,
          source: cached.source as 'live' | 'stale' | 'error',
          message: cached.message,
          ...JSON.parse(cached.detail_json),
        }),
        cache: 'hit',
      });
    }
    // 缓存过期，返回 stale 并允许刷新
    return res.json({
      ...detailToJson({
        noteId: cached.note_id,
        fetchedAt: cached.fetched_at,
        source: 'stale',
        message: `缓存已过期（${cached.fetched_at}），可点击刷新获取最新数据。`,
        ...JSON.parse(cached.detail_json),
      }),
      cache: 'stale',
    });
  }
  // 无缓存：尝试实时拉取
  fetchNoteDetail(noteId)
    .then((detail) => {
      const fetchedAt = new Date().toISOString();
      saveNoteDetail({
        account_key: TARGET_ACCOUNT_KEY,
        note_id: noteId,
        fetched_at: fetchedAt,
        detail_json: JSON.stringify(detail),
        source: 'live',
        message: null,
      });
      res.json(detailToJson({ ...detail, fetchedAt, source: 'live' }));
    })
    .catch((e) => {
      const err = e as XhsCollectError;
      res.json(detailToJson({
        noteId,
        fetchedAt: new Date().toISOString(),
        source: 'error',
        message: `实时获取失败（${err.code}）：${err.message}。暂无缓存数据可展示。`,
        rawRows: [],
        basic: {},
        engagement: {},
        dailyTrends: {},
        hourlyTrends: {},
        trafficSources: [],
        audience: { gender: [], ages: [], cities: [], interests: [] },
      }));
    });
});

// POST /api/xhs/notes/:noteId/detail/refresh
app.post('/api/xhs/notes/:noteId/detail/refresh', (req, res) => {
  const noteId = req.params.noteId;
  if (!isValidNoteId(noteId)) {
    return res.status(400).json({ error: '非法的笔记 ID' });
  }
  if (!noteIdBelongsToAccount(TARGET_ACCOUNT_KEY, noteId)) {
    return res.status(404).json({ error: '该笔记不属于当前账号', code: 'NOTE_NOT_FOUND' });
  }
  fetchNoteDetail(noteId)
    .then((detail) => {
      const fetchedAt = new Date().toISOString();
      saveNoteDetail({
        account_key: TARGET_ACCOUNT_KEY,
        note_id: noteId,
        fetched_at: fetchedAt,
        detail_json: JSON.stringify(detail),
        source: 'live',
        message: null,
      });
      res.json(detailToJson({ ...detail, fetchedAt, source: 'live' }));
    })
    .catch((e) => {
      const err = e as XhsCollectError;
      // 有缓存则返回 stale，无缓存 error，绝不写 demo
      const cached = getNoteDetail(TARGET_ACCOUNT_KEY, noteId);
      if (cached) {
        res.json({
          ...detailToJson({
            noteId,
            fetchedAt: cached.fetched_at,
            source: 'stale',
            message: `刷新失败（${err.code}）：${err.message}。已展示上次真实数据。`,
            ...JSON.parse(cached.detail_json),
          }),
        });
        return;
      }
      res.json(detailToJson({
        noteId,
        fetchedAt: new Date().toISOString(),
        source: 'error',
        message: `刷新失败（${err.code}）：${err.message}。暂无缓存数据可展示。`,
        rawRows: [],
        basic: {},
        engagement: {},
        dailyTrends: {},
        hourlyTrends: {},
        trafficSources: [],
        audience: { gender: [], ages: [], cities: [], interests: [] },
      }));
    });
});

registerProductivityRoutes(app);
const notionPipeline = registerNotionRoutes(app);
const tasksService = registerTasksRoutes(app);
const businessMetrics = registerMetricsRoutes(app);
const workLog = registerWorkLogRoutes(app);
const checkin = registerCheckinRoutes(app, { workLog });
const planService = registerPlanRoutes(app, { workLog });
const collectGate = new CollectGate(workLog.store);
businessMetrics.gate = collectGate;
registerContentRoutes(app, { workLog, gate: collectGate });
const incomeService = registerIncomeRoutes(app, { workLog, gate: collectGate });
const plugins = registerPlugins(app, { workLog });
registerIntegrationRoutes(app, { workLog });
const productHandle = registerProductRoutes(app, { openclaw: plugins.openclaw, notionPipeline, metrics: businessMetrics });
const workMix = new WorkMixService({
  loadTasks: () => fetchNotionTasks(defaultNotionTaskConfig(), defaultTaskPortfolioConfig().taskDataSourceId),
  log: new TaskStatusLog(workLog.store),
  entries: (days, now) => workLog.overview(days, now).entries,
});
const ceoHub = registerCeoRoutes(app, { workMix: () => workMix });
const projectsService = registerProjectsRoutes(app, { workLog, ceo: ceoHub, metrics: businessMetrics });
const reportDeps = { income: incomeService, ceo: ceoHub, projects: projectsService, plan: planService, metrics: businessMetrics, tasks: tasksService, portfolio: productHandle.getOverview, openclaw: plugins.openclaw, pipeline: notionPipeline, checkin };
const reviewService = registerReviewRoutes(app, { workLog, report: reportDeps });
registerAgentRoutes(app, { workLog, checkin, report: reportDeps, reviews: reviewService });

const weatherClient = createWeatherClient({ locationLabelResolver: createLocationLabelResolver() });

app.post('/api/weather/today', async (req, res) => {
  try {
    // 演示模式不打外部天气接口
    if (isDemoMode()) {
      res.status(200).json({ status: 'unavailable', locationLabel: '电脑当前位置', timezone: '', localDate: '', fetchedAt: null, current: null, today: null, errorCode: 'WEATHER_DISABLED' });
      return;
    }
    res.json(await weatherClient.getToday(req.body));
  } catch {
    res.status(200).json({
      status: 'unavailable',
      locationLabel: '电脑当前位置',
      timezone: '',
      localDate: '',
      fetchedAt: null,
      current: null,
      today: null,
      errorCode: 'WEATHER_UPSTREAM_UNAVAILABLE',
    });
  }
});

// Production: serve the prebuilt React app from the same localhost origin.
// Development continues to use Vite on port 5173.
const frontendDist = resolve(dirname(fileURLToPath(import.meta.url)), '../../frontend/dist');
if (existsSync(resolve(frontendDist, 'index.html'))) {
  app.use(express.static(frontendDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    return res.sendFile(resolve(frontendDist, 'index.html'));
  });
}

app.listen(PORT, BIND_HOST, () => {
  const interrupted = productivity.interruptOrphanRunningRuns();
  if (interrupted > 0) {
    console.log(`[sync] interrupted ${interrupted} orphan running run(s)`);
  }
  console.log(`✅ OPC 一人公司后端已启动: http://127.0.0.1:${PORT}`);
  if (process.env.DISABLE_SCHEDULERS === '1') return;
  startProductivityScheduler();
});
