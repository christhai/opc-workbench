import type { OpenclawOverview, PublishPlatformActivity, JobSummary, AgentSummary } from './openclawConsole';

/**
 * 演示模式下 OpenClaw 插件返回的虚构数据。
 * 关键约束：绝不打开 ~/.openclaw、不读 SQLite、不执行 openclaw CLI —— 页面照样能完整预览。
 */

const DAY = 86_400_000;

function dateKey(offsetDays: number, now: number): string {
  return new Date(now - offsetDays * DAY).toISOString().slice(0, 10);
}

export function demoOpenclawOverview(days = 14, now = Date.now()): OpenclawOverview {
  const dayKeys = Array.from({ length: days }, (_, i) => dateKey(days - 1 - i, now));
  const cells = (pattern: Array<[number, number]>) => dayKeys.map((d, i) => ({ date: d, ok: pattern[i % pattern.length][0], failed: pattern[i % pattern.length][1] }));
  const steady: Array<[number, number]> = [[1, 0], [1, 0], [2, 0], [1, 0], [1, 0], [0, 0], [1, 0]];
  const flaky: Array<[number, number]> = [[1, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 0], [0, 0]];

  const mkJob = (id: string, name: string, agent: string, pattern: Array<[number, number]>, extra: Partial<JobSummary> = {}): JobSummary => ({
    id, name, agent, enabled: true, kind: 'script', schedule: '每天 08:00',
    model: null, fallbacks: [], nextRunAt: now + 12 * 3_600_000, running: false,
    lastRunAt: now - 6 * 3_600_000, lastStatus: 'ok', consecutiveErrors: 0,
    runs: days, ok: days - 2, failed: 2, successRate: (days - 2) / days,
    avgDurationMs: 42_000, tokens: 0, cells: cells(pattern), ...extra,
  });

  const jobs: JobSummary[] = [
    mkJob('demo-publish-wechat', '公众号草稿生成', 'main', steady),
    mkJob('demo-publish-community', '私域社群同步', 'main', steady),
    mkJob('demo-metrics', '经营指标采集', 'main', flaky, { consecutiveErrors: 1, lastStatus: 'error' }),
  ];

  const publishActivity: PublishPlatformActivity[] = [
    { platform: '公众号', jobs: ['demo-publish-wechat'], enabledJobs: 1, cells: cells(steady), okTotal: 11, failedTotal: 0, lastOkAt: now - 6 * 3_600_000, streakDays: 12 },
    { platform: '私域社群', jobs: ['demo-publish-community'], enabledJobs: 1, cells: cells(steady), okTotal: 11, failedTotal: 0, lastOkAt: now - 7 * 3_600_000, streakDays: 9 },
  ];

  const agents: AgentSummary[] = [
    { id: 'main', jobsTotal: jobs.length, jobsEnabled: jobs.length, runs7d: 9, failed7d: 1, successRate7d: 0.89, avgDurationMs7d: 40_000, tokens7d: 128_000, lastRunAt: now - 6 * 3_600_000 },
  ];

  return {
    generatedAt: new Date(now).toISOString(),
    days: dayKeys,
    publishActivity,
    dataSource: { available: true, runsFrom: dayKeys[0], runsTo: dayKeys[dayKeys.length - 1], runsCount: days * jobs.length },
    agents,
    jobs,
    failures: [
      { at: now - 26 * 3_600_000, jobId: 'demo-metrics', jobName: '经营指标采集', reason: 'timeout', message: '采集后台页面超时（演示数据）', durationMs: 90_000, model: null },
    ],
    failureReasons: [{ reason: 'timeout', count: 1 }],
    models: [{ provider: 'demo', model: 'demo-model', runs: 9, ok: 8, failed: 1, tokens: 128_000, fallbackRuns: 0 }],
    upcoming: [{ jobId: 'demo-metrics', name: '经营指标采集', agent: 'main', at: now + 12 * 3_600_000 }],
    host: { loadAvg: [1.2, 1.1, 0.9], cpuCount: 8, uptimeHours: 96, diskTotalGb: 500, diskFreeGb: 220, memTotalGb: 16, memAvailableGb: 9, swapUsedGb: 0.4, openclawMemoryMb: [{ label: 'openclaw', processes: 1, rssMb: 180 }] },
    services: { gateway: { up: true }, chrome9222: { up: true, pages: 2 }, chrome18800: { up: false, pages: null } },
    loginCheck: null,
    backup: { ok: true, time: new Date(now - 8 * 3_600_000).toISOString(), ageHours: 8, snapshot: 'demo-backup', message: '', warnings: [], snapshots: 7 },
  };
}

export function demoSkillsOverview() {
  const now = Date.now();
  const skill = (name: string, title: string, description: string, scripts: string[]) => ({
    name, kind: 'own' as const, sourceLabel: '自己写的', title, description,
    version: '0.1.0', versionSource: 'SKILL.md' as const, rev: null,
    lastModified: now - 3 * DAY, fileCount: 4, scripts, agents: ['main'],
    copies: [{ agent: 'main', path: `~/.openclaw/agents/main/skills/${name}`, rev: null, lastModified: now - 3 * DAY, fileCount: 4 }],
    drift: null, recentFiles: [], changes: [], usedByJobs: [],
  });
  return {
    generatedAt: new Date(now).toISOString(),
    skills: [
      skill('content-publish', '内容发布', '把写好的稿子发到公众号草稿箱（演示数据）', ['publish.mjs']),
      skill('metrics-collect', '指标采集', '读取各后台的经营指标（演示数据）', ['collect.mjs']),
    ],
    totals: { own: 2, thirdParty: 0, changedLast7d: 0, drift: 0 },
  };
}
