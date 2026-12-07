// 前端共享类型定义（与后端返回结构对应）

export interface CreatorProfile {
  name: string;
  followers: number;
  following: number;
  likesCollects: number;
  creatorLevel: number;
  levelProgress: string;
  bio: string;
  raw?: Record<string, unknown>;
}

export interface CreatorMetric {
  key: string;
  label: string;
  total: number;
  trend: number[]; // 每日趋势
  unit?: string;
  /** 平台接口原始字段名（保留用于排查字段变更） */
  rawName?: string;
  /** 原始 total 值（未格式化） */
  rawTotal?: number;
}

export interface NotePerformance {
  id: string;
  rank: number;
  title: string;
  date: string;
  views: number;
  likes: number;
  collects: number;
  comments: number;
  url?: string;
  collectRate?: number; // 收藏率
  lowPerformance?: boolean; // 是否低表现
}

export type XhsPeriod = 'seven' | 'thirty';

export interface PeriodMetrics {
  period: XhsPeriod;
  metrics: CreatorMetric[];
}

export interface XhsSnapshot {
  id: number;
  syncedAt: string;
  profile: CreatorProfile | null;
  notes: NotePerformance[];
  periods: Record<XhsPeriod, PeriodMetrics>;
  source: 'live' | 'demo' | 'stale' | 'error';
  message?: string;
  /** 兼容旧快照：仅当旧数据存在单组 metrics 时提供（视为 seven） */
  metrics?: CreatorMetric[];
}

/** 按周期查询返回的轻量快照（API period 返回） */
export interface XhsPeriodView {
  syncedAt: string;
  source: 'live' | 'demo' | 'stale' | 'error';
  period: XhsPeriod;
  profile: CreatorProfile | null;
  notes: NotePerformance[];
  metrics: CreatorMetric[];
  message?: string;
}

export interface ConnectorStatus {
  id: 'feishu';
  label: string;
  enabled: boolean;
  available: boolean;
  identity?: string;
  scope?: string;
  lastSyncAt?: string | null;
  lastError?: string | null;
  itemsRead?: number;
  roundCount?: number;
  lastSuccessCount?: number;
  lastRoundOk?: boolean;
  usingStaleSnapshot?: boolean;
  hasCurrentUserId?: boolean;
  lastSuccessAt?: string | null;
  hint?: string;
  permission?: string;
  errorCode?: string | null;
  busyStatus?: string | null;
  helperVersion?: string | null;
  helperBuildId?: string | null;
  needsReconnect?: boolean;
  statusLabel?: string;
  windowStatus?: string | null;
}


export interface AppSettings {
  refreshMinutes: number;
  privacyNotice: string;
  autoScheduleEnabled?: boolean;
  autoCompleteEnabled?: boolean;
  feishuEnabled?: boolean;
  feishuChatAllowlist?: string[];
  feishuP2pEnabled?: boolean;
  feishuAllowAll?: boolean;
  aiAnalysisEnabled?: boolean;
  aiPlanningConsent?: boolean;
  aiAutoSyncEnabled?: boolean;
  timezone?: string;
}

export type WeatherStatus = 'live' | 'cache' | 'stale' | 'unavailable';
export type WeatherUiPhase =
  | 'need_permission'
  | 'locating'
  | 'fetching'
  | 'live'
  | 'cache'
  | 'stale'
  | 'geo_denied'
  | 'geo_timeout'
  | 'unsupported'
  | 'unavailable';

export interface TodayWeatherResponse {
  status: WeatherStatus;
  locationLabel: string;
  timezone: string;
  localDate: string;
  fetchedAt: string | null;
  current: {
    temperatureC: number;
    apparentTemperatureC: number | null;
    conditionCode: string;
    conditionLabel: string;
    windKph: number | null;
  } | null;
  today: {
    minC: number;
    maxC: number;
    precipitationProbabilityPct: number | null;
  } | null;
  errorCode?:
    | 'WEATHER_DISABLED'
    | 'WEATHER_TIMEOUT'
    | 'WEATHER_UPSTREAM_UNAVAILABLE'
    | 'WEATHER_RESPONSE_INVALID';
}

// ===== 单篇笔记详情 =====
export interface NoteDetailBasic {
  impressions?: number;
  views?: number;
  coverClickRate?: number; // 百分比数值
  avgViewTimeSeconds?: number;
  newFollowers?: number;
}

export interface NoteDetailEngagement {
  likes?: number;
  collects?: number;
  comments?: number;
  shares?: number;
}

export interface NoteDetailRow {
  section: string;
  metric: string;
  value: string;
  extra: string;
}

export interface NoteTrafficSource {
  name: string;
  percent: number;
  impressions?: number;
  views?: number;
  engagements?: number;
}

export interface NoteAudienceSlice {
  name: string;
  percent: number;
}

export interface NoteAudience {
  gender: NoteAudienceSlice[];
  ages: NoteAudienceSlice[];
  cities: NoteAudienceSlice[];
  interests: NoteAudienceSlice[];
}

export interface CreatorNoteDetail {
  noteId: string;
  fetchedAt: string;
  source: 'live' | 'stale' | 'error';
  message?: string;
  cache?: 'hit' | 'stale';
  rawRows: NoteDetailRow[];
  basic: NoteDetailBasic;
  engagement: NoteDetailEngagement;
  dailyTrends: Record<string, Array<{ date: string; value: number }>>;
  hourlyTrends: Record<string, Array<{ dateTime: string; value: number }>>;
  trafficSources: NoteTrafficSource[];
  audience: NoteAudience;
  title?: string;
  publishedAt?: string;
}

// ===== 账号信息（V1.2 账号切换与隔离）=====
export type XhsVerificationStatus = 'verified' | 'mismatch' | 'unconnected' | 'unknown';

/** 当前绑定账号信息（由 /xhs/account 返回） */
export interface XhsAccountInfo {
  accountKey: string;
  displayName: string;
  publicProfileUrl: string;
  creatorCenterUrl: string;
  /** 预期账号（配置在环境变量/常量） */
  expected: {
    displayName: string;
    publicUserId: string;
    publicProfileUrl: string;
    creatorCenterUrl: string;
  };
  /** 采集用 Chrome 当前登录态：'verified' | 'mismatch' | 'unconnected' | 'unknown' */
  verificationStatus: XhsVerificationStatus;
  verifiedAt?: string | null;
  lastSyncAt?: string | null;
  /** 当前实时检测到的登录账号名（可能与预期不符） */
  loginDisplayName?: string | null;
  followers?: number | null;
  notesCount?: number;
  message?: string;
}

export interface XhsAccountVerify {
  ok: boolean;
  verificationStatus: XhsVerificationStatus;
  accountKey: string;
  displayName: string;
  followers?: number | null;
  notesCount?: number;
  verifiedAt: string;
  message?: string;
}

/** OpenClaw 控制台（只读） */
export type OpenclawFailureReason = 'overloaded' | 'billing' | 'timeout' | 'command' | 'auth' | 'other';

export interface OpenclawJobCell {
  date: string;
  ok: number;
  failed: number;
}

export interface OpenclawJob {
  id: string;
  name: string;
  agent: string;
  enabled: boolean;
  kind: 'ai' | 'script';
  schedule: string;
  model: string | null;
  fallbacks: string[];
  nextRunAt: number | null;
  running: boolean;
  lastRunAt: number | null;
  lastStatus: string | null;
  consecutiveErrors: number;
  runs: number;
  ok: number;
  failed: number;
  successRate: number | null;
  avgDurationMs: number | null;
  tokens: number;
  cells: OpenclawJobCell[];
}

export interface OpenclawAgent {
  id: string;
  jobsTotal: number;
  jobsEnabled: number;
  runs7d: number;
  failed7d: number;
  successRate7d: number | null;
  avgDurationMs7d: number | null;
  tokens7d: number;
  lastRunAt: number | null;
}

export interface OpenclawFailure {
  at: number;
  jobId: string;
  jobName: string;
  reason: OpenclawFailureReason;
  message: string;
  durationMs: number | null;
  model: string | null;
}

export interface OpenclawOverview {
  generatedAt: string;
  days: string[];
  publishActivity: PublishPlatformActivity[];
  dataSource: { available: boolean; error?: string; runsFrom: string | null; runsTo: string | null; runsCount: number };
  agents: OpenclawAgent[];
  jobs: OpenclawJob[];
  failures: OpenclawFailure[];
  failureReasons: Array<{ reason: OpenclawFailureReason; count: number }>;
  models: Array<{ provider: string; model: string; runs: number; ok: number; failed: number; tokens: number; fallbackRuns: number }>;
  upcoming: Array<{ jobId: string; name: string; agent: string; at: number }>;
  host: {
    loadAvg: [number, number, number];
    cpuCount: number;
    uptimeHours: number;
    diskTotalGb: number | null;
    diskFreeGb: number | null;
    memTotalGb: number;
    memAvailableGb: number | null;
    swapUsedGb: number | null;
    openclawMemoryMb: Array<{ label: string; processes: number; rssMb: number }>;
  };
  services: {
    gateway: { up: boolean };
    chrome9222: { up: boolean; pages: number | null };
    chrome18800: { up: boolean; pages: number | null };
  };
  loginCheck: { checkedAt: string; ageHours: number; results: Array<{ id: string; name: string; state: string; detail: string }> } | null;
  backup: { ok: boolean; time: string; ageHours: number; snapshot: string | null; message: string; warnings: string[]; snapshots: number } | null;
}

/** 内容流水线（Notion，只读） */
export interface PipelineItem {
  id: string;
  title: string;
  category: string;
  status: string;
  createdAt: string;
  editedAt: string;
  ageDays: number;
  url: string;
}

export interface PipelineOverview {
  generatedAt: string;
  source: { configured: boolean; ok: boolean; error?: string; total: number };
  totals: { total: number; byStatus: Record<string, number>; draftBacklog: number; staleDrafts: number; publishedRate: number | null };
  funnel: Array<{ category: string; total: number; counts: Record<string, number> }>;
  daily: Array<{ date: string; total: number; byCategory: Record<string, number> }>;
  dailyCategories: string[];
  review: PipelineItem[];
  stale: PipelineItem[];
  published: Array<{ id: string; title: string; category: string; publishDate: string | null; link: string | null; url: string }>;
  titles: { recent: number; avgLength: number | null; duplicatedPhrases: Array<{ phrase: string; count: number }> };
}

export interface PublishPlatformActivity {
  platform: string;
  jobs: string[];
  enabledJobs: number;
  cells: Array<{ date: string; ok: number; failed: number }>;
  okTotal: number;
  failedTotal: number;
  lastOkAt: number | null;
  streakDays: number;
}

/** 产品管理（只读） */
export type PortfolioProductId = 'content' | 'xhs' | 'demo' | 'other';

export interface PortfolioTaskBrief {
  id: string;
  name: string;
  status: string;
  priority: string | null;
  url: string;
  staleDays: number;
}

export interface PortfolioProductStats {
  product: PortfolioProductId;
  open: number;
  byStatus: Record<string, number>;
  done30d: number;
  doing: PortfolioTaskBrief[];
  review: PortfolioTaskBrief[];
  todo: PortfolioTaskBrief[];
  staleDoing: number;
  okr: PortfolioTaskBrief[];
}

export interface PortfolioHygiene {
  realTasks: number;
  autoDrafts: number;
  archived: number;
  openReal: number;
  withoutDuePct: number | null;
  withoutPriorityPct: number | null;
  withoutSprintPct: number | null;
  doing: number;
  review: number;
  staleDoing: number;
}

export interface PortfolioSite {
  id: string;
  name: string;
  url: string;
  product: PortfolioProductId;
  reachable: boolean;
  status: number | null;
  ms: number | null;
  title: string | null;
  hasDescription: boolean;
  hasCanonical: boolean;
  bodyTextChars: number | null;
  prerendered: boolean | null;
  robotsOk: boolean;
  sitemapUrls: number | null;
  error?: string;
}

export interface PortfolioRepo {
  siteId: string;
  name: string;
  exists: boolean;
  branch: string | null;
  lastCommitDate: string | null;
  lastCommitSubject: string | null;
  commits7d: number;
  commits30d: number;
  unpushed: number;
  dirtyFiles: number;
  localSitemapUrls: number | null;
}

export interface PortfolioAction {
  id: string;
  severity: 'high' | 'medium' | 'low';
  product: PortfolioProductId;
  title: string;
  why: string;
}

export interface PortfolioOverview {
  generatedAt: string;
  notion: { configured: boolean; ok: boolean; error?: string; totalPages: number };
  products: PortfolioProductStats[];
  hygiene: PortfolioHygiene | null;
  sites: PortfolioSite[];
  repos: PortfolioRepo[];
  actions: PortfolioAction[];
}

/** 经营指标（流量 / 会员 / 收入） */
export type MetricLine = 'content' | 'xhs' | 'demo';

export interface MetricView {
  id: string;
  label: string;
  line: MetricLine;
  unit: string;
  source: 'auto:zsxq' | 'auto:wechat' | 'auto:xhs' | 'manual';
  hint: string;
  higherIsBetter: boolean;
  latest: { date: string; value: number; origin: string; note: string | null } | null;
  previous: { date: string; value: number } | null;
  delta: number | null;
  ageDays: number | null;
  stale: boolean;
  series: Array<{ date: string; value: number }>;
}

export interface MetricsCollectStatus {
  running: boolean;
  /** false = 未配置，采集器不会运行 */
  configured: boolean;
  lastAt: string | null;
  lastError: string | null;
}

export interface MetricsOverview {
  generatedAt: string;
  metrics: MetricView[];
  collect: { zsxq: MetricsCollectStatus; wechat: MetricsCollectStatus; xhs: MetricsCollectStatus };
}

/** 待办（Notion 看板，只读） */
export interface FocusItem {
  id: string;
  source: 'notion';
  title: string;
  reason: string;
  score: number;
  product: PortfolioProductId | null;
  due: string | null;
  url: string | null;
  list: string | null;
}

export interface TaskCard {
  id: string;
  name: string;
  status: string;
  priority: string | null;
  product: PortfolioProductId;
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
    byProduct: Array<{ product: PortfolioProductId; open: number }>;
    hygiene: PortfolioHygiene | null;
  };
  focus: FocusItem[];
}

/** 工作量记录 */
export type WorkLine = 'content' | 'xhs' | 'demo' | 'infra' | 'agent' | 'other';
/** 和 Notion 任务库的 Sub-Catalog 是同一组 */
export type WorkType = '产品研发' | '内容运营' | 'Growth流量增长' | 'AI自动化' | '平台运维' | '商业化变现' | '客户咨询服务' | '经营管理' | '学习研究';

export interface WorkEntry {
  id: number;
  date: string;
  line: WorkLine;
  type: WorkType;
  hours: number;
  note: string;
  outcome: string | null;
  createdAt: string;
  source?: 'ui' | 'checkin' | 'agent';
}

export interface WorkLogOverview {
  generatedAt: string;
  today: string;
  since: string;
  entries: WorkEntry[];
}

/** 每日打卡 */
export interface CheckinItem {
  id: string;
  label: string;
  hint: string;
  line: WorkLine;
  type: WorkType;
  defaultMinutes: number;
  automated: boolean;
  minutes: number;
  checked: boolean;
  checkedAt: string | null;
  recordedMinutes: number;
}

export interface CheckinOverview {
  generatedAt: string;
  date: string;
  today: string;
  items: CheckinItem[];
  done: number;
  total: number;
  recordedMinutes: number;
  history: Array<{ date: string; done: number; total: number }>;
  fullStreak: number;
  minuteChoices: number[];
}

/** 周报与复盘 */
export interface ReportMetricRow {
  id: string;
  label: string;
  unit: string;
  value: number;
  asOf: string;
  ageDays: number | null;
  stale: boolean;
  changeSincePrev: number | null;
  weekChange: number | null;
  higherIsBetter: boolean;
}

export interface ReportBucket {
  bucket: string;
  label: string;
  planned: number;
  actual: number;
  pct: number | null;
}

export interface WeeklyReportPayload {
  type: 'weekly';
  generatedAt: string;
  today: string;
  weekStart: string;
  attention: string[];
  errors: Record<string, string>;
  text: string;
  sections: {
    work?: { weekStart: string; weekHours: number; lastWeekHours: number; planHours: number; daysLogged: number; dayHours: number; buckets: ReportBucket[] };
    metrics?: { lines: Record<string, { label: string; metrics: ReportMetricRow[] }>; dataIssues: string[]; staleManual: string[] };
    actions?: { actions: Array<{ severity: 'high' | 'medium' | 'low'; product: string; title: string; why: string }>; sites: unknown[]; repos: Array<{ name: string; unpushed: number }> };
    todo?: { focus: Array<{ title: string; reason: string; source: string; product: string | null }> };
    openclaw?: { agents: Array<{ id: string; successRate7d: number | null; runs7d: number; failed7d: number }>; worstJobs: Array<{ name: string; successRate: number; failed: number; runs: number }> };
    pipeline?: { ok: boolean; draftBacklog?: number; staleDrafts?: number; publishedRate?: number | null; reviewCount?: number };
    checkin?: { done: number; total: number; remaining: string[]; fullStreak: number };
  };
}

export interface WeeklyReviewRow {
  weekStart: string;
  reflection: string;
  mainOutcome: string;
  secondaryOutcomes: string[];
  notDoing: string;
  updatedAt: string;
}

export interface WeeklySnapshotRow {
  weekStart: string;
  takenAt: string;
  weekHours: number;
  planHours: number;
  buckets: Record<string, number>;
  metrics: Record<string, number>;
}

export interface WeeklyReportResponse {
  report: WeeklyReportPayload;
  reviews: WeeklyReviewRow[];
  snapshots: WeeklySnapshotRow[];
}

/** 内容表现（公众号） */
export type ContentTier = 'hit' | 'good' | 'normal' | 'low' | 'new';

export interface ContentArticle {
  msgId: number;
  itemIdx: number;
  title: string;
  publishDate: string;
  readUv: number;
  daily: number[];
  dailyEnd: string | null;
  link: string | null;
  ageDays: number;
  tier: ContentTier;
  gained: number | null;
  early3: number | null;
  source: { key: string; label: string; confidence: 'high' | 'medium' | 'manual' | 'none'; matchedTitle: string | null; score: number | null };
}

export interface ContentSourceStat {
  key: string;
  label: string;
  jobs: string[];
  count: number;
  matureCount: number;
  avgReaders: number | null;
  medianReaders: number | null;
  hits: number;
  hitRate: number | null;
  best: { title: string; readUv: number } | null;
}

export interface ContentOverview {
  generatedAt: string;
  fetchedAt: string | null;
  today: string;
  source: { ok: boolean; error?: string; articles: number };
  thresholds: { median: number; hit: number; good: number; low: number; sample: number };
  totals: { articles: number; hits: number; readersTotal: number; attributed: number; unattributed: number };
  sources: ContentSourceStat[];
  articles: ContentArticle[];
  sourceOptions: Array<{ key: string; label: string }>;
  notion: { ok: boolean; error?: string };
}

/** OpenClaw 技能总览 */
export interface SkillCopy {
  agent: string;
  path: string;
  rev: string | null;
  lastModified: number;
  fileCount: number;
}

export interface SkillChange {
  at: number;
  agent: string;
  fromRev: string;
  toRev: string;
  added: string[];
  modified: string[];
  removed: string[];
  summary: string;
}

export interface SkillEntry {
  name: string;
  kind: 'own' | 'third-party';
  sourceLabel: string;
  title: string;
  description: string;
  version: string | null;
  versionSource: 'SKILL.md' | '_meta.json' | null;
  rev: string | null;
  lastModified: number;
  fileCount: number;
  scripts: string[];
  agents: string[];
  copies: SkillCopy[];
  drift: { newerAgent: string; differentFiles: number } | null;
  recentFiles: Array<{ path: string; at: number; agent: string }>;
  changes: SkillChange[];
  usedByJobs: Array<{ id: string; name: string }>;
}

export interface SkillsOverview {
  generatedAt: string;
  skills: SkillEntry[];
  totals: { own: number; thirdParty: number; changedLast7d: number; drift: number };
}

/** OPC 经营规划（Notion 经营中枢） */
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
  review: 'overdue' | 'soon' | 'ok' | null;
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

/** 项目（如小红书 AI 工作流）：每周 5 个数字 + 两个比率 */
export interface ProjectWeekly {
  weekStart: string;
  posts: number;
  hours: number;
  impressions: number;
  visits: number;
  leads: number;
  note: string | null;
}

export interface ProjectView {
  id: string;
  product: string | null;
  name: string;
  channel: string;
  positioning: string;
  weeks: number;
  postsPerWeek: number;
  hoursBudget: number;
  hoursBudgetWeeks: number;
  leadsTarget: number | null;
  links: { project?: string; epic?: string; decision?: string };
  schedule: { start: string | null; end: string | null; weekNumber: number | null; daysLeft: number | null; started: boolean };
  weekly: ProjectWeekly[];
  totals: { posts: number; hours: number; impressions: number; visits: number; leads: number };
  ratios: { leadsPerHour: number | null; visitRate: number | null };
  currentWeekStart: string;
  tasks: { total: number; done: number; doing: number; todo: number } | null;
  channelStats: ChannelStats | null;
  alerts: Array<{ level: 'info' | 'warn' | 'bad'; text: string }>;
}

export interface ChannelStats {
  source: string;
  date: string;
  period: string | null;
  followers: number | null;
  impressions: number | null;
  views: number | null;
  ctrPct: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
  netFollowers: number | null;
  profileVisits: number | null;
}

/** 工作内容分布（按 Notion 任务的 Sub-Catalog + 工时记录的类型） */
export type WorkMixWindow = 'week' | 'd30' | 'quarter';

export interface WorkMixTask {
  id: string;
  name: string;
  url: string;
  status: string;
  priority: string | null;
  due: string | null;
}

export interface WorkMixRow {
  sub: string;
  total: number;
  done: number;
  inProgress: number;
  todo: number;
  doneIn: Record<WorkMixWindow, number>;
  hours: Record<WorkMixWindow, number>;
  tasks: { inProgress: WorkMixTask[]; todo: WorkMixTask[]; done: WorkMixTask[] };
}

export interface WorkMix {
  generatedAt: string;
  ok: boolean;
  error: string | null;
  windows: Record<WorkMixWindow, { from: string; to: string }>;
  rows: WorkMixRow[];
  trackingSince: string | null;
  totals: { tasks: number; done: number; inProgress: number; todo: number; uncategorized: number };
}

export interface IntegrationsInfo {
  agents: {
    tokenConfigured: boolean;
    lastWriteAt: string | null;
    clients: Array<{ id: string; name: string; how: string }>;
  };
  platforms: Array<{ id: string; name: string; state: 'configured' | 'unconfigured' | 'planned'; detail: string; steps: string[] }>;
  supplements: Array<{ id: string; name: string; state: 'installed' | 'missing'; version: string | null; detail: string; steps: string[] }>;
}

/** WorkBuddy / Claude Code 等助手的自动化总览（统一形状；OpenClaw 有自己的 OpenclawOverview） */
export type AutomationSourceId = 'workbuddy' | 'claude-code';

export interface AutomationJob {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean | null;
  schedule: string | null;
  model: string | null;
  skills: string[];
  nextRunAt: number | null;
  lastRunAt: number | null;
  runs: number;
  ok: number;
  failed: number;
  successRate: number | null;
  cells: OpenclawJobCell[];
}

export interface AutomationOverview {
  source: AutomationSourceId;
  generatedAt: string;
  days: string[];
  dataSource: { available: boolean; error?: string; note?: string };
  jobs: AutomationJob[];
}

/** 收入变现（只读后台汇总；金额单位：元） */
export type IncomeSourceId = 'zsxq' | 'wechat';

export interface IncomeChannel {
  source: IncomeSourceId;
  label: string;
  thisMonth: number;
  lastMonth: number;
  momPct: number | null;
  thisYear: number;
  lastYear: number;
  lastYearSamePeriod: number;
  total: number;
  bestMonth: { month: string; amount: number } | null;
  breakdownThisYear: Array<{ kind: string; label: string; amount: number }>;
  fetchedAt: string | null;
  error: string | null;
  extra: Record<string, number>;
}

export interface IncomeOverview {
  generatedAt: string;
  today: string;
  months: string[];
  channels: IncomeChannel[];
  monthly: Record<IncomeSourceId, number[]>;
  monthlyTotal: number[];
  years: Array<{ year: string; zsxq: number; wechat: number; total: number }>;
  totals: { thisMonth: number; lastMonth: number; momPct: number | null; thisYear: number; lastYear: number; lastYearSamePeriod: number; total: number };
  insights: string[];
  hasData: boolean;
}
