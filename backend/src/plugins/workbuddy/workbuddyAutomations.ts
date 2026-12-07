import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { emptyCells, lastDays, localDateKey, unavailable, type AutomationJob, type AutomationOverview } from '../automation';

/**
 * WorkBuddy 自动化只读总览。数据来自它本机的 SQLite（默认 ~/.workbuddy-ai/workbuddy.db）：
 *   automations      —— 任务名称、启停、调度（iCal RRULE）、模型、技能
 *   automation_runs  —— 每次运行的成功/失败与时间
 * 只选非敏感列：不读 prompt、工作目录、会话标题、runs_json、metadata_json、报错原文。
 * 数据库以 readonly + query_only 打开，本模块没有任何写入。
 */

export interface WorkbuddyConfig {
  dbPath: string;
}

export function defaultWorkbuddyConfig(env: NodeJS.ProcessEnv = process.env): WorkbuddyConfig {
  const home = env.WORKBUDDY_HOME?.trim() || join(homedir(), '.workbuddy-ai');
  return { dbPath: env.WORKBUDDY_DB_PATH?.trim() || join(home, 'workbuddy.db') };
}

const DAY_ZH: Record<string, string> = { MO: '一', TU: '二', WE: '三', TH: '四', FR: '五', SA: '六', SU: '日' };
const p2 = (n: number) => String(n).padStart(2, '0');

/** 把 iCal RRULE 翻成人话；认不出的原样返回，不瞎猜。 */
export function describeRrule(rrule: string | null, scheduleType: string | null, scheduledAt: string | null): string {
  if (!rrule) return scheduledAt ? `一次 · ${scheduledAt}` : scheduleType === 'once' ? '一次' : '—';
  const parts = Object.fromEntries(rrule.split(';').map((kv) => kv.split('=') as [string, string]));
  const interval = Number(parts.INTERVAL || 1);
  const time = parts.BYHOUR !== undefined ? ` ${p2(Number(parts.BYHOUR))}:${p2(Number(parts.BYMINUTE || 0))}` : '';
  switch (parts.FREQ) {
    case 'DAILY': return `${interval > 1 ? `每 ${interval} 天` : '每天'}${time}`;
    case 'HOURLY': return interval > 1 ? `每 ${interval} 小时` : '每小时';
    case 'WEEKLY': {
      const days = parts.BYDAY ? parts.BYDAY.split(',').map((d) => DAY_ZH[d] ?? d).join('、') : '';
      return `${interval > 1 ? `每 ${interval} 周` : '每周'}${days ? `${days}` : ''}${time}`;
    }
    case 'MONTHLY': return `${interval > 1 ? `每 ${interval} 个月` : '每月'}${parts.BYMONTHDAY ? ` ${parts.BYMONTHDAY} 日` : ''}${time}`;
    default: return rrule;
  }
}

function parseSkills(json: string | null): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v)) return [];
    return v.map((s) => (typeof s === 'string' ? s : (s as { name?: string })?.name ?? '')).filter(Boolean).slice(0, 12);
  } catch {
    return [];
  }
}

interface AutomationRow {
  id: string;
  name: string;
  status: string | null;
  schedule_type: string | null;
  rrule: string | null;
  scheduled_at: string | null;
  next_run_at: number | null;
  last_run_at: number | null;
  model_id: string | null;
  skills_json: string | null;
}

interface RunRow {
  automation_id: string;
  created_at: number | null;
  result_success: number | null;
  status: string | null;
}

export function readWorkbuddyOverview(days = 14, config: WorkbuddyConfig = defaultWorkbuddyConfig(), now = Date.now()): AutomationOverview {
  const dayKeys = lastDays(days, now);
  if (!existsSync(config.dbPath)) return unavailable('workbuddy', dayKeys, '没有找到 WorkBuddy 数据库（可用 WORKBUDDY_HOME 指定目录）', now);
  let db: Database.Database | null = null;
  try {
    db = new Database(config.dbPath, { readonly: true, fileMustExist: true });
    db.pragma('query_only = ON');
    const autos = db
      .prepare('SELECT id, name, status, schedule_type, rrule, scheduled_at, next_run_at, last_run_at, model_id, skills_json FROM automations WHERE deleted_at IS NULL ORDER BY created_at')
      .all() as AutomationRow[];
    const sinceMs = Date.parse(`${dayKeys[0]}T00:00:00`);
    const runs = db
      .prepare('SELECT automation_id, created_at, result_success, status FROM automation_runs WHERE created_at >= ?')
      .all(sinceMs) as RunRow[];

    const byJob = new Map<string, RunRow[]>();
    for (const r of runs) byJob.set(r.automation_id, [...(byJob.get(r.automation_id) ?? []), r]);

    const jobs: AutomationJob[] = autos.map((a) => {
      const cells = emptyCells(dayKeys);
      let ok = 0;
      let failed = 0;
      for (const r of byJob.get(a.id) ?? []) {
        if (r.created_at == null) continue;
        const cell = cells.find((c) => c.date === localDateKey(r.created_at as number));
        if (!cell) continue;
        if (r.result_success === 1) { cell.ok += 1; ok += 1; }
        else if (r.result_success === 0 || /fail|error/i.test(r.status ?? '')) { cell.failed += 1; failed += 1; }
      }
      const total = ok + failed;
      return {
        id: a.id,
        name: a.name,
        description: null,
        enabled: (a.status ?? '').toUpperCase() === 'ACTIVE',
        schedule: describeRrule(a.rrule, a.schedule_type, a.scheduled_at),
        model: a.model_id && a.model_id !== 'auto' ? a.model_id : null,
        skills: parseSkills(a.skills_json),
        nextRunAt: a.next_run_at,
        lastRunAt: a.last_run_at,
        runs: total,
        ok,
        failed,
        successRate: total ? ok / total : null,
        cells,
      };
    });
    return { source: 'workbuddy', generatedAt: new Date(now).toISOString(), days: dayKeys, dataSource: { available: true }, jobs };
  } catch {
    return unavailable('workbuddy', dayKeys, '无法读取 WorkBuddy 数据库（版本可能不兼容，或应用正在升级）', now);
  } finally {
    db?.close();
  }
}

export function demoWorkbuddyOverview(days = 14, now = Date.now()): AutomationOverview {
  const dayKeys = lastDays(days, now);
  const mk = (id: string, name: string, schedule: string, pattern: Array<[number, number]>, extra: Partial<AutomationJob> = {}): AutomationJob => {
    const cells = dayKeys.map((date, i) => ({ date, ok: pattern[i % pattern.length][0], failed: pattern[i % pattern.length][1] }));
    const ok = cells.reduce((s, c) => s + c.ok, 0);
    const failed = cells.reduce((s, c) => s + c.failed, 0);
    return { id, name, description: null, enabled: true, schedule, model: null, skills: [], nextRunAt: now + 5 * 3_600_000, lastRunAt: now - 19 * 3_600_000, runs: ok + failed, ok, failed, successRate: ok + failed ? ok / (ok + failed) : null, cells, ...extra };
  };
  return {
    source: 'workbuddy',
    generatedAt: new Date(now).toISOString(),
    days: dayKeys,
    dataSource: { available: true, note: '演示数据（虚构）' },
    jobs: [
      mk('demo-wb-1', '每日 AI 新闻推送', '每天 09:00', [[1, 0]], { skills: ['web-search'] }),
      mk('demo-wb-2', '每周工作周报', '每周五 17:00', [[0, 0], [0, 0], [0, 0], [0, 0], [1, 0], [0, 0], [0, 1]], { skills: [] }),
      mk('demo-wb-3', '竞品页面巡检', '每 6 小时', [[1, 0], [1, 1], [1, 0]], { enabled: false }),
    ],
  };
}
