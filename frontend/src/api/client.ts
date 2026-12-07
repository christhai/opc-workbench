import type {
  AppSettings,
  CreatorNoteDetail,
  CreatorProfile,
  CreatorMetric,
  NotePerformance,
  XhsPeriod,
  XhsPeriodView,
  XhsSnapshot,
  XhsAccountInfo,
  XhsAccountVerify,
  TodayWeatherResponse,
  OpenclawOverview,
  PipelineOverview,
  PortfolioOverview,
  MetricsOverview,
  TasksOverview,
  WorkLogOverview,
  WorkEntry,
  CheckinOverview,
  WeeklyReportResponse,
  ContentOverview,
  SkillsOverview,
  CeoOverview,
  CeoNote,
  ProjectView,
  WorkMix,
  WeeklyReviewRow,
  IntegrationsInfo,
  AutomationOverview,
  IncomeOverview,
  AutomationSourceId,
} from '../types';
import { parseApiError, parseNetworkError } from './parseApiError';

const BASE = '/api';

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const method = String(options?.method || 'GET').toUpperCase();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
  } catch {
    throw parseNetworkError(method, path);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw parseApiError(res.status, body, method, path);
  }
  const text = await res.text().catch(() => '');
  if (!text.trim()) {
    if (res.status === 204) return undefined as T;
    throw parseApiError(res.status, '', method, path);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw parseApiError(res.status, text, method, path);
  }
}

export const api = {
  // 健康检查
  health: () => request<{ ok: boolean; time: string; buildId?: string; promptVersion?: string; schemaVersion?: string }>('/health'),

  // 插件（可选集成；由 WORKBENCH_PLUGINS 启用）
  getPlugins: () => request<{ enabled: string[]; available: Array<{ id: string; name: string; description: string }>; demo?: boolean }>('/plugins'),

  // 接入状态：AI 助手（Agent 接口）与各平台连接
  getIntegrations: () => request<IntegrationsInfo>('/integrations'),

  // 小红书账号
  getAccount: () => request<XhsAccountInfo>('/xhs/account'),
  verifyAndSync: () => request<XhsAccountVerify>('/xhs/account/verify-sync', { method: 'POST' }),

  // 小红书同步
  syncXhs: () => request<XhsSnapshot>('/xhs/sync', { method: 'POST' }),
  getXhsSnapshot: (period?: XhsPeriod) =>
    request<XhsSnapshot | XhsPeriodView | null>(
      `/xhs/snapshot${period ? `?period=${period}` : ''}`
    ),
  // 单篇笔记详情
  getNoteDetail: (noteId: string) => request<CreatorNoteDetail>(`/xhs/notes/${noteId}/detail`),
  refreshNoteDetail: (noteId: string) =>
    request<CreatorNoteDetail>(`/xhs/notes/${noteId}/detail/refresh`, { method: 'POST' }),

  // 待办
  getConnectorStatus: () => request<{ connectors: import('../types').ConnectorStatus[]; settings: import('../types').AppSettings }>('/productivity/connectors/status'),
  clearAiCache: () => request<{ ok: boolean }>('/productivity/ai/cache/clear', { method: 'POST' }),

  // 设置
  getSettings: () => request<AppSettings>('/settings'),
  postTodayWeather: (body: { latitude: number; longitude: number; timezone: string }) =>
    request<TodayWeatherResponse>('/weather/today', { method: 'POST', body: JSON.stringify(body) }),
  updateSettings: (patch: Partial<AppSettings> & { confirmAiUpload?: boolean; confirmAiPlanningUpload?: boolean }) =>
    request<AppSettings>('/settings', { method: 'PATCH', body: JSON.stringify(patch) }),

  // OpenClaw 控制台（只读）
  getProjects: () => request<{ projects: ProjectView[] }>('/projects'),
  recordProjectWeekly: (id: string, body: { date?: string; posts?: number; hours?: number; impressions?: number; visits?: number; leads?: number; note?: string }) =>
    request<ProjectView>(`/projects/${id}/weekly`, { method: 'POST', body: JSON.stringify(body) }),
  getWorkMix: (refresh = false) => request<WorkMix>(`/ceo/workmix${refresh ? '?refresh=1' : ''}`),
  getCeoOverview: (refresh = false) => request<CeoOverview>(`/ceo/overview${refresh ? '?refresh=1' : ''}`),
  addCeoNote: (body: { text: string; type?: string; tags?: string[]; detail?: string }) => request<CeoNote>('/ceo/notes', { method: 'POST', body: JSON.stringify(body) }),
  setCeoNoteStatus: (id: string, status: string) => request<CeoNote>(`/ceo/notes/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  getOpenclawSkills: (refresh = false) => request<SkillsOverview>(`/openclaw/skills${refresh ? '?refresh=1' : ''}`),
  getAutomationOverview: (source: AutomationSourceId, days = 14) => request<AutomationOverview>(`/${source}/overview?days=${days}`),
  getIncomeOverview: (refresh = false) => request<IncomeOverview>(`/income/overview${refresh ? '?refresh=1' : ''}`),
  getOpenclawOverview: (days = 14) => request<OpenclawOverview>(`/openclaw/overview?days=${days}`),

  // 内容流水线（Notion，只读）
  getPipeline: (refresh = false) => request<PipelineOverview>(`/notion/pipeline${refresh ? '?refresh=1' : ''}`),

  getPortfolio: (refresh = false) => request<PortfolioOverview>(`/products/overview${refresh ? '?refresh=1' : ''}`),

  // 经营指标（自动采集 + 手动录入，只写本地数据库）
  getMetrics: () => request<MetricsOverview>('/metrics/overview'),
  recordMetric: (entry: { date: string; metric: string; value: number; note?: string }) =>
    request<{ ok: boolean }>('/metrics/entry', { method: 'POST', body: JSON.stringify(entry) }),
  collectMetrics: (source: 'zsxq' | 'wechat' | 'xhs' | 'all' = 'all') =>
    request<{ ok: boolean; errors: Array<{ source: string; message: string }>; overview: MetricsOverview }>('/metrics/collect', { method: 'POST', body: JSON.stringify({ source }) }),

  getTasksOverview: (refresh = false) => request<TasksOverview>(`/tasks/overview${refresh ? '?refresh=1' : ''}`),

  // 工作量记录（只写本地数据库）
  getWorkLog: (days = 60) => request<WorkLogOverview>(`/worklog/overview?days=${days}`),
  addWorkEntry: (entry: { date: string; line: string; type: string; hours: number; note?: string; outcome?: string }) =>
    request<{ ok: boolean }>('/worklog/entry', { method: 'POST', body: JSON.stringify(entry) }),
  deleteWorkEntry: (id: number) => request<{ ok: boolean }>(`/worklog/entry/${id}`, { method: 'DELETE' }),
  // 内容表现（公众号）
  getContentOverview: (refresh = false) => request<ContentOverview>(`/content/overview${refresh ? '?refresh=1' : ''}`),
  setArticleSource: (msgId: number, itemIdx: number, sourceKey: string | null) =>
    request<{ ok: boolean }>(`/content/articles/${msgId}/${itemIdx}/source`, { method: 'PUT', body: JSON.stringify({ sourceKey }) }),

  // 周报与复盘（和 OpenClaw 读的是同一份报告）
  getWeeklyReport: (collect = false) => request<WeeklyReportResponse>(`/report/weekly${collect ? '?collect=1' : ''}`),
  putReview: (week: string, review: { reflection: string; mainOutcome: string; secondaryOutcomes: string[]; notDoing: string }) =>
    request<{ ok: boolean; review: WeeklyReviewRow }>(`/reviews/${week}`, { method: 'PUT', body: JSON.stringify(review) }),

  // 每周时间计划（存在服务器上，报告和 OpenClaw 也读它）
  getPlan: () => request<{ plan: Record<string, number>; saved: boolean; updatedAt: string | null }>('/plan'),
  putPlan: (plan: Record<string, number>) => request<{ plan: Record<string, number>; saved: boolean; updatedAt: string | null }>('/plan', { method: 'PUT', body: JSON.stringify(plan) }),
  updateWorkEntry: (id: number, fields: { date?: string; line?: string; type?: string; hours?: number; note?: string; outcome?: string }) =>
    request<{ ok: boolean; entry: WorkEntry }>(`/worklog/entry/${id}`, { method: 'PATCH', body: JSON.stringify(fields) }),

  // 每日打卡（勾选会把时间记进工作量，只写本地数据库）
  getCheckin: (date?: string) => request<CheckinOverview>(`/checkin/overview${date ? `?date=${date}` : ''}`),
  toggleCheckin: (date: string, itemId: string, checked: boolean) =>
    request<CheckinOverview>('/checkin/toggle', { method: 'POST', body: JSON.stringify({ date, itemId, checked }) }),
  setCheckinMinutes: (itemId: string, minutes: number, date: string) =>
    request<CheckinOverview>('/checkin/minutes', { method: 'POST', body: JSON.stringify({ itemId, minutes, date }) }),

};

export type { CreatorNoteDetail, CreatorProfile, CreatorMetric, NotePerformance, XhsSnapshot, XhsPeriodView, XhsAccountInfo, XhsAccountVerify };
