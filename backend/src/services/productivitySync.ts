import { readFeishu } from '../connectors/feishu';
import { PRODUCTIVITY_ERROR_CODES, ProductivityError } from '../connectors/errors';
import type { ArgvRunner } from '../connectors/safeExec';
import type { ConnectorStatus, StandardizedItem } from '../connectors/types';
import { getSettings, productivity, type TodoRow } from '../db';
import { redactText } from './redact';
import { analyzeUnstructuredSources, type AnalyzerDeps } from './actionIntentAnalyzer';
import { getDeepseekRuntimeConfig } from '../config/runtimeConfig';
import { persistFeishuAgenda } from './calendarItems';
import { publicTodoDto } from './publicDto';
import { canonicalEventKey } from '../productivitySchemaV3';

export interface SyncDeps extends AnalyzerDeps {
  feishuRunner?: ArgvRunner;
  includeAi?: boolean;
}

export type ConnectorErrorItem = { connector: string; code?: string; message?: string };

export interface CommitSyncResult {
  runId: number;
  status: string;
  created: number;
  updated: number;
  itemsSeen: number;
  candidateCount: number;
  candidates: unknown[];
  connectorErrors: ConnectorErrorItem[];
  ai: {
    inputUnits: number;
    cacheHits: number;
    calls: number;
    actionable: number;
    review: number;
    rejected: number;
    deferred: number;
    waitingForAi: boolean;
    errorCode?: string;
  };
  calendarEventCount: number;
  receipt: string;
  write: boolean;
  errorCode?: string | null;
  errorMessage?: string | null;
  startedAt?: string;
  finishedAt?: string | null;
}

let activeRunId: number | null = null;
let activePromise: Promise<CommitSyncResult> | null = null;

function settingsFlags() {
  const s = getSettings();
  return {
    feishuEnabled: s.feishuEnabled !== false,
    autoScheduleEnabled: s.autoScheduleEnabled === true,
    autoCompleteEnabled: s.autoCompleteEnabled === true,
    aiAnalysisEnabled: s.aiAnalysisEnabled === true,
    aiAutoSyncEnabled: s.aiAutoSyncEnabled === true,
    feishuChatAllowlist: Array.isArray(s.feishuChatAllowlist) ? (s.feishuChatAllowlist as string[]) : [],
    feishuP2pEnabled: s.feishuP2pEnabled === true,
    feishuAllowAll: s.feishuAllowAll === true,
  };
}

export interface CollectResult {
  items: StandardizedItem[];
  connectorErrors: Array<{ connector: string; code?: string; message?: string }>;
  checkpointPatches: Array<{ connector: string; config: unknown; cursor?: string }>;
  extras: Record<string, unknown>;
}

export async function collectStandardizedItems(deps: SyncDeps = {}, options: { persistCheckpoints?: boolean } = {}): Promise<CollectResult> {
  const flags = settingsFlags();
  const items: StandardizedItem[] = [];
  const connectorErrors: Array<{ connector: string; code?: string; message?: string }> = [];
  const checkpointPatches: Array<{ connector: string; config: unknown; cursor?: string }> = [];
  const extras: Record<string, unknown> = {};

  if (flags.feishuEnabled) {
    const feishu = await readFeishu({
      runner: deps.feishuRunner,
      allowlist: flags.feishuChatAllowlist,
      p2pEnabled: flags.feishuP2pEnabled,
      allowAll: flags.feishuAllowAll,
      timeoutMs: flags.feishuAllowAll || flags.feishuChatAllowlist.length > 0 ? 20_000 : 12_000,
    });
    items.push(...feishu.items.filter((i) => i.sourceType !== 'feishu_calendar'));
    extras.feishuEvents = feishu.items.filter((i) => i.sourceType === 'feishu_calendar');
    extras.feishuCount = feishu.items.filter((i) => i.sourceType === 'feishu_message').length;
    extras.feishuOk = feishu.ok;
    extras.feishuPartial = feishu.extra?.partial === true;
    extras.feishuHasCurrentUserId = feishu.extra?.hasCurrentUserId === true;
    extras.feishuIdentity = feishu.identity;
    extras.feishuTokenStatus = feishu.extra?.tokenStatus;
    extras.feishuChatCount = feishu.extra?.chatCount ?? 0;
    extras.feishuChatsRead = feishu.extra?.chatsRead ?? 0;
    extras.feishuChatsFailed = feishu.extra?.chatsFailed ?? 0;
    extras.feishuTruncatedChats = feishu.extra?.truncatedChats ?? 0;
    extras.feishuErrorCode = feishu.errorCode || null;
    if (feishu.ok) {
      checkpointPatches.push({
        connector: 'feishu',
        config: {
          identity: feishu.identity,
          tokenStatus: feishu.extra?.tokenStatus,
          chatCount: feishu.extra?.chatCount ?? 0,
          allowlistCount: feishu.extra?.allowlistCount ?? 0,
          chatsRead: feishu.extra?.chatsRead ?? 0,
          chatsFailed: feishu.extra?.chatsFailed ?? 0,
          truncatedChats: feishu.extra?.truncatedChats ?? 0,
          lastRoundPartial: feishu.extra?.partial === true,
        },
      });
    }
    if (!feishu.ok) connectorErrors.push({ connector: 'feishu', code: feishu.errorCode, message: redactText(feishu.errorMessage || '', 160) });
  }

  if (options.persistCheckpoints) {
    for (const patch of checkpointPatches) productivity.saveCheckpoint(patch.connector, patch.config, patch.cursor);
  }

  return { items, connectorErrors, checkpointPatches, extras };
}

function parseCheckpointConfig(raw?: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function roundStatus(cfg: Record<string, unknown>, lastSuccessAt?: string | null): {
  itemsRead: number;
  roundCount: number;
  lastSuccessCount: number;
  lastRoundOk: boolean;
  lastRoundPartial: boolean;
  usingStaleSnapshot: boolean;
  hasCurrentUserId: boolean;
  chatsRead: number;
  chatsFailed: number;
  truncatedChats: number;
  statusLabel: string;
  available: boolean;
} {
  const hasRound = Object.prototype.hasOwnProperty.call(cfg, 'lastRoundOk') || Object.prototype.hasOwnProperty.call(cfg, 'lastRoundCount');
  const lastRoundOk = cfg.lastRoundOk === true;
  const lastRoundPartial = cfg.lastRoundPartial === true;
  const roundCount = hasRound ? Number(cfg.lastRoundCount ?? 0) : 0;
  const lastSuccessCount = Number(cfg.lastSuccessCount ?? 0);
  const usingStaleSnapshot = lastRoundOk
    ? false
    : cfg.usingStaleSnapshot === true || (hasRound && Boolean(lastSuccessAt));
  let statusLabel = '未同步';
  if (hasRound && lastRoundOk && lastRoundPartial) statusLabel = '部分可读';
  else if (hasRound && lastRoundOk) statusLabel = '可读';
  else if (hasRound) statusLabel = '不可读';
  else if (lastSuccessAt) statusLabel = '旧快照';
  return {
    itemsRead: roundCount,
    roundCount,
    lastSuccessCount,
    lastRoundOk,
    lastRoundPartial,
    usingStaleSnapshot,
    hasCurrentUserId: cfg.hasCurrentUserId === true,
    chatsRead: Number(cfg.chatsRead ?? 0),
    chatsFailed: Number(cfg.chatsFailed ?? 0),
    truncatedChats: Number(cfg.truncatedChats ?? 0),
    statusLabel,
    available: lastRoundOk,
  };
}

export async function getConnectorStatuses(_deps: SyncDeps = {}): Promise<ConnectorStatus[]> {
  const flags = settingsFlags();
  const feishuCp = productivity.getCheckpoint('feishu');
  const ai = getDeepseekRuntimeConfig();
  const feishuCfg = parseCheckpointConfig(feishuCp?.config_json);
  const feishuRound = roundStatus(feishuCfg, feishuCp?.last_success_at);

  const feishuHint = feishuRound.lastRoundOk
    ? (flags.aiAnalysisEnabled && ai.configured ? '最近 3 天聊天需经 DeepSeek 分析后才进入待办' : 'AI 分析未开启：飞书不会自动生成待办')
    : (feishuRound.usingStaleSnapshot ? '本轮不可读，未使用旧会话数冒充本轮读取' : '本轮不可读');

  return [
    {
      id: 'feishu',
      label: '飞书',
      enabled: flags.feishuEnabled,
      available: feishuRound.lastRoundOk,
      lastSyncAt: feishuCp?.last_success_at ?? null,
      lastSuccessAt: feishuCp?.last_success_at ?? null,
      lastError: feishuRound.lastRoundOk ? null : String(feishuCfg.lastRoundError || '') || null,
      itemsRead: feishuRound.itemsRead,
      roundCount: feishuRound.roundCount,
      lastSuccessCount: feishuRound.lastSuccessCount || Number(feishuCfg.chatCount ?? 0),
      lastRoundOk: feishuRound.lastRoundOk,
      lastRoundPartial: feishuRound.lastRoundPartial,
      usingStaleSnapshot: feishuRound.usingStaleSnapshot,
      hasCurrentUserId: feishuRound.hasCurrentUserId,
      chatsRead: feishuRound.chatsRead,
      chatsFailed: feishuRound.chatsFailed,
      truncatedChats: feishuRound.truncatedChats,
      statusLabel: feishuRound.statusLabel,
      hint: feishuHint,
    },
  ];
}

export async function previewSync(deps: SyncDeps = {}) {
  const before = productivity.snapshotRowHashes();
  const collected = await collectStandardizedItems(deps, { persistCheckpoints: false });
  const feishuItems = collected.items.filter((i) => i.sourceType === 'feishu_message' || i.sourceType === 'feishu_calendar');
  const unstructured = collected.items.filter((i) => i.sourceType === 'feishu_message');
  const after = productivity.snapshotRowHashes();
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new ProductivityError(PRODUCTIVITY_ERROR_CODES.VALIDATION_ERROR, '预览产生了写入');
  }
  return {
    write: false,
    itemsSeen: collected.items.length,
    feishuCount: feishuItems.length,
    calendarEventCount: 0,
    pendingAnalysis: unstructured.length,
    cacheHits: 0,
    deferred: unstructured.length,
    candidateCount: 0,
    candidates: [] as unknown[],
    connectorErrors: collected.connectorErrors,
    hashes: after,
    receipt: `飞书 ${feishuItems.length} 条 · 待分析 ${unstructured.length} 条（预览不调用模型）`,
  };
}

export function getSyncRunPublic(id: number): CommitSyncResult | null {
  const row = productivity.getSyncRun(id);
  if (!row) return null;
  let parsed: Record<string, unknown> = {};
  if (row.result_json) {
    try {
      const value = JSON.parse(row.result_json);
      parsed = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    } catch {
      parsed = {};
    }
  }
  const connectorErrors = Array.isArray(parsed.connectorErrors) ? parsed.connectorErrors as ConnectorErrorItem[] : [];
  const ai = parsed.ai && typeof parsed.ai === 'object'
    ? parsed.ai as CommitSyncResult['ai']
    : {
      inputUnits: 0,
      cacheHits: 0,
      calls: 0,
      actionable: 0,
      review: 0,
      rejected: 0,
      deferred: 0,
      waitingForAi: false,
    };
  return {
    runId: row.id,
    status: row.status,
    created: Number(parsed.created ?? row.items_created ?? 0),
    updated: Number(parsed.updated ?? row.items_updated ?? 0),
    itemsSeen: Number(parsed.itemsSeen ?? row.items_seen ?? 0),
    candidateCount: Number(parsed.candidateCount ?? 0),
    candidates: [],
    connectorErrors,
    ai,
    calendarEventCount: Number(parsed.calendarEventCount ?? 0),
    receipt: typeof parsed.receipt === 'string' ? parsed.receipt : '',
    write: true,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export function startCommitSync(deps: SyncDeps = {}): { runId: number; status: 'running' } {
  if (activeRunId != null && activePromise) {
    return { runId: activeRunId, status: 'running' };
  }
  const runId = productivity.startSyncRun('all');
  activeRunId = runId;
  activePromise = runCommitSync(runId, deps).finally(() => {
    if (activeRunId === runId) {
      activeRunId = null;
      activePromise = null;
    }
  });
  return { runId, status: 'running' };
}

export async function commitSync(deps: SyncDeps = {}): Promise<CommitSyncResult> {
  const started = startCommitSync(deps);
  if (activePromise) return activePromise;
  const dto = getSyncRunPublic(started.runId);
  if (!dto) {
    throw new ProductivityError(PRODUCTIVITY_ERROR_CODES.VALIDATION_ERROR, '同步记录不存在');
  }
  return dto;
}

async function runCommitSync(runId: number, deps: SyncDeps = {}): Promise<CommitSyncResult> {
  const flags = settingsFlags();
  try {
    const collected = await collectStandardizedItems(deps, { persistCheckpoints: false });
    const connectorErrors: ConnectorErrorItem[] = [...collected.connectorErrors];
    if (flags.feishuEnabled) {
      productivity.recordConnectorRound('feishu', {
        ok: collected.extras.feishuOk === true,
        roundCount: Number(collected.extras.feishuCount || 0),
        errorCode: collected.extras.feishuErrorCode ? String(collected.extras.feishuErrorCode) : null,
        extra: {
          identity: collected.extras.feishuIdentity,
          tokenStatus: collected.extras.feishuTokenStatus,
          ...(collected.extras.feishuOk === true ? { chatCount: collected.extras.feishuChatCount } : {}),
          hasCurrentUserId: collected.extras.feishuHasCurrentUserId === true,
          chatsRead: Number(collected.extras.feishuChatsRead || 0),
          chatsFailed: Number(collected.extras.feishuChatsFailed || 0),
          truncatedChats: Number(collected.extras.feishuTruncatedChats || 0),
          lastRoundPartial: collected.extras.feishuPartial === true,
        },
      });
    }
    let created = 0;
    let updated = 0;
    let calendarEventCount = 0;

    if (flags.feishuEnabled) {
      const feishuEvents = (collected.extras.feishuEvents || []) as StandardizedItem[];
      const complete = collected.extras.feishuOk === true && collected.extras.feishuPartial !== true;
      const mapped = [];
      for (const item of feishuEvents) {
        const start = String(item.payload.start || item.createdAt || '');
        const end = String(item.payload.end || item.dueAt || '');
        if (!start || !end) continue;
        try {
          mapped.push({
            canonicalEventKey: canonicalEventKey({
              provider: 'feishu',
              calendarIdentifier: 'feishu',
              eventIdentifier: item.sourceExternalId,
              occurrenceStartAt: start,
            }),
            eventIdentifier: item.sourceExternalId,
            occurrenceStartAt: start,
            startAt: start,
            endAt: end,
            title: item.title,
          });
        } catch {
          /* skip events without stable times */
        }
      }
      calendarEventCount = mapped.length;
      persistFeishuAgenda(mapped, {
        fromAt: new Date(Date.now() - 7 * 86400000).toISOString(),
        toAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        timezone: String(getSettings().timezone || 'Asia/Shanghai'),
        complete,
        status: complete ? 'ok' : 'partial',
        errorCode: complete ? null : PRODUCTIVITY_ERROR_CODES.FEISHU_SCOPE_LIMITED,
      });
    }

    const includeAi = deps.includeAi ?? (flags.aiAnalysisEnabled && (deps.aiEnabled || flags.aiAnalysisEnabled));
    let aiStats = {
      inputUnits: 0,
      cacheHits: 0,
      calls: 0,
      actionable: 0,
      review: 0,
      rejected: 0,
      deferred: 0,
      waitingForAi: false,
      errorCode: undefined as string | undefined,
    };
    const unstructured = collected.items.filter((i) => i.sourceType === 'feishu_message');
    if (includeAi && unstructured.length) {
      const stats = await analyzeUnstructuredSources(unstructured, deps);
      aiStats = {
        inputUnits: stats.inputUnits,
        cacheHits: stats.cacheHits,
        calls: stats.calls,
        actionable: stats.actionable,
        review: stats.review,
        rejected: stats.rejected,
        deferred: stats.deferred,
        waitingForAi: stats.waitingForAi,
        errorCode: stats.errorCode,
      };
      created += stats.createdTodoIds.length;
      updated += stats.updatedTodoIds.length;
      if (!stats.waitingForAi && !stats.errorCode) {
        const feishuPatch = collected.checkpointPatches.find((p) => p.connector === 'feishu');
        if (feishuPatch) productivity.saveCheckpoint(feishuPatch.connector, feishuPatch.config, feishuPatch.cursor);
      }
    } else if (unstructured.length) {
      aiStats.deferred = unstructured.length;
      aiStats.waitingForAi = true;
    }

    const status = connectorErrors.length || aiStats.errorCode || aiStats.waitingForAi || aiStats.deferred ? 'partial' : 'ok';
    const receipt = `飞书 ${collected.extras.feishuCount ?? 0} 条 · AI 分析 ${aiStats.inputUnits} 条 → 待办 ${aiStats.actionable} / 复核 ${aiStats.review} / 忽略 ${aiStats.rejected} · 缓存命中 ${aiStats.cacheHits}`;
    const result: CommitSyncResult = {
      runId,
      status,
      created,
      updated,
      itemsSeen: collected.items.length,
      candidateCount: aiStats.actionable,
      candidates: [],
      connectorErrors,
      ai: aiStats,
      calendarEventCount: 0,
      receipt,
      write: true,
      errorCode: connectorErrors[0]?.code ?? aiStats.errorCode ?? null,
      errorMessage: connectorErrors[0]?.message ?? null,
    };
    productivity.finishSyncRun(runId, {
      status,
      items_seen: collected.items.length,
      items_created: created,
      items_updated: updated,
      error_code: result.errorCode ?? null,
      error_message: result.errorMessage ? redactText(result.errorMessage, 160) : null,
      result_json: JSON.stringify({
        created,
        updated,
        itemsSeen: collected.items.length,
        candidateCount: aiStats.actionable,
        connectorErrors,
        ai: aiStats,
        calendarEventCount: 0,
        receipt,
      }),
    });
    return result;
  } catch (e) {
    const message = e instanceof Error ? e.message : '同步失败';
    const errorCode = e instanceof ProductivityError ? e.code : 'INTERNAL_ERROR';
    productivity.finishSyncRun(runId, {
      status: 'error',
      error_code: errorCode,
      error_message: redactText(message, 160),
      result_json: JSON.stringify({ receipt: '', connectorErrors: [], calendarEventCount: 0 }),
    });
    throw e;
  }
}

export function mapTodoRow(row: TodoRow) {
  return publicTodoDto(row as unknown as Record<string, unknown>);
}

export { OPC_CALENDAR_NAME } from '../connectors/types';
