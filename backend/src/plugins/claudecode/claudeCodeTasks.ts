import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { emptyCells, lastDays, unavailable, type AutomationJob, type AutomationOverview } from '../automation';

/**
 * Claude Code 定时任务（Desktop scheduled tasks）只读清单。
 * 官方文档说明每个任务有一个文件夹 <配置目录>/scheduled-tasks/<任务名>/SKILL.md，
 * frontmatter 里有 name 和 description，正文是提示词；调度、工作目录、启停状态保存在 Claude Desktop 内部，
 * 不在这个文件里。所以这里只列名称和描述，不读正文（提示词），也不声称知道调度和运行记录。
 */

export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), '.claude');
}

/** 只解析文件开头 `---` 之间的 name / description，正文不读。 */
export function parseFrontmatter(text: string): { name?: string; description?: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  const out: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^(name|description):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

export function readClaudeCodeOverview(days = 14, env: NodeJS.ProcessEnv = process.env, now = Date.now()): AutomationOverview {
  const dayKeys = lastDays(days, now);
  const dir = join(claudeConfigDir(env), 'scheduled-tasks');
  if (!existsSync(dir)) {
    return { source: 'claude-code', generatedAt: new Date(now).toISOString(), days: dayKeys, dataSource: { available: true, note: noteText(0) }, jobs: [] };
  }
  try {
    const jobs: AutomationJob[] = [];
    for (const name of readdirSync(dir).sort()) {
      const file = join(dir, name, 'SKILL.md');
      if (!existsSync(file) || !statSync(file).isFile()) continue;
      const fm = parseFrontmatter(readFileSync(file, 'utf8').slice(0, 4000));
      jobs.push({
        id: name,
        name: fm.name || name,
        description: fm.description || null,
        enabled: null,
        schedule: null,
        model: null,
        skills: [],
        nextRunAt: null,
        lastRunAt: null,
        runs: 0,
        ok: 0,
        failed: 0,
        successRate: null,
        cells: emptyCells(dayKeys),
      });
    }
    return { source: 'claude-code', generatedAt: new Date(now).toISOString(), days: dayKeys, dataSource: { available: true, note: noteText(jobs.length) }, jobs };
  } catch {
    return unavailable('claude-code', dayKeys, '无法读取 Claude Code 的 scheduled-tasks 目录', now);
  }
}

function noteText(n: number): string {
  return n
    ? '只列出任务名称和描述。调度、启停状态和运行记录保存在 Claude Desktop 内部，请在 Claude Desktop 的 Scheduled 页面查看。'
    : '没有找到本机的 Claude Code 定时任务（Desktop 的 scheduled tasks）。云端任务、/loop 不在本机文件里，这里看不到。';
}

export function demoClaudeCodeOverview(days = 14, now = Date.now()): AutomationOverview {
  const dayKeys = lastDays(days, now);
  const mk = (id: string, name: string, description: string): AutomationJob => ({
    id, name, description, enabled: null, schedule: null, model: null, skills: [], nextRunAt: null, lastRunAt: null, runs: 0, ok: 0, failed: 0, successRate: null, cells: emptyCells(dayKeys),
  });
  return {
    source: 'claude-code',
    generatedAt: new Date(now).toISOString(),
    days: dayKeys,
    dataSource: { available: true, note: '演示数据（虚构）。' + noteText(2) },
    jobs: [mk('daily-code-review', 'daily-code-review', '每天早上审查昨天合并的代码'), mk('dependency-audit', 'dependency-audit', '每周检查依赖更新')],
  };
}
