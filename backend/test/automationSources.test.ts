import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enabledPluginIds, registerPlugins } from '../src/plugins';
import { describeRrule, readWorkbuddyOverview } from '../src/plugins/workbuddy/workbuddyAutomations';
import { parseFrontmatter, readClaudeCodeOverview } from '../src/plugins/claudecode/claudeCodeTasks';
import { WorkLogService, WorkLogStore } from '../src/services/workLog';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'opc-auto-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  vi.unstubAllEnvs();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const NOW = Date.parse('2026-12-07T12:00:00');

function makeWorkbuddyDb(): string {
  const path = join(tmp(), 'workbuddy.db');
  const db = new Database(path);
  db.exec(`CREATE TABLE automations (id TEXT, name TEXT, prompt TEXT, status TEXT, schedule_type TEXT, next_run_at INTEGER, last_run_at INTEGER, cwds TEXT, rrule TEXT, scheduled_at TEXT, model_id TEXT, skills_json TEXT, created_at INTEGER, deleted_at INTEGER);
    CREATE TABLE automation_runs (thread_id TEXT, automation_id TEXT, status TEXT, thread_title TEXT, runs_json TEXT, result_success INTEGER, created_at INTEGER);`);
  db.prepare('INSERT INTO automations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('a1', '每日 AI 新闻', 'SECRET PROMPT', 'ACTIVE', 'recurring', NOW + 3600_000, NOW - 3600_000, '["/Users/x/private"]', 'FREQ=DAILY;BYHOUR=11;BYMINUTE=0', null, 'auto', '["web-search"]', 1, null);
  db.prepare('INSERT INTO automations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('a2', '已暂停任务', 'p', 'PAUSED', 'recurring', null, null, '[]', 'FREQ=WEEKLY;BYDAY=FR;BYHOUR=17;BYMINUTE=30', null, 'deepseek-v4', '[]', 2, null);
  db.prepare('INSERT INTO automations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('a3', '已删除', 'p', 'ACTIVE', 'recurring', null, null, '[]', null, null, 'auto', '[]', 3, NOW);
  const run = db.prepare('INSERT INTO automation_runs VALUES (?,?,?,?,?,?,?)');
  run.run('t1', 'a1', 'done', 'SECRET TITLE', '{"secret":1}', 1, NOW - 3600_000);
  run.run('t2', 'a1', 'done', 't', '{}', 1, NOW - 90_000_000);
  run.run('t3', 'a1', 'failed', 't', '{}', 0, NOW - 2 * 3600_000);
  db.close();
  return path;
}

describe('describeRrule', () => {
  it('translates common rules and leaves unknown ones alone', () => {
    expect(describeRrule('FREQ=DAILY;BYHOUR=11;BYMINUTE=0', 'recurring', null)).toBe('每天 11:00');
    expect(describeRrule('FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=9;BYMINUTE=5', null, null)).toBe('每周一、五 09:05');
    expect(describeRrule('FREQ=HOURLY;INTERVAL=6', null, null)).toBe('每 6 小时');
    expect(describeRrule('FREQ=YEARLY;BYMONTH=1', null, null)).toBe('FREQ=YEARLY;BYMONTH=1');
    expect(describeRrule(null, 'once', '2026-12-08 09:00')).toBe('一次 · 2026-12-08 09:00');
  });
});

describe('readWorkbuddyOverview', () => {
  it('lists non-deleted automations with run stats and never leaks prompts or paths', () => {
    const o = readWorkbuddyOverview(14, { dbPath: makeWorkbuddyDb() }, NOW);
    expect(o.dataSource.available).toBe(true);
    expect(o.jobs.map((j) => j.name)).toEqual(['每日 AI 新闻', '已暂停任务']);
    const j = o.jobs[0];
    expect(j).toMatchObject({ enabled: true, schedule: '每天 11:00', model: null, skills: ['web-search'], ok: 2, failed: 1, runs: 3 });
    expect(j.successRate).toBeCloseTo(2 / 3);
    expect(o.jobs[1]).toMatchObject({ enabled: false, schedule: '每周五 17:30', model: 'deepseek-v4' });
    const text = JSON.stringify(o);
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('/Users/x/private');
    expect(o.days).toHaveLength(14);
  });

  it('degrades honestly when the database is missing or unreadable', () => {
    expect(readWorkbuddyOverview(14, { dbPath: join(tmp(), 'nope.db') }, NOW)).toMatchObject({ dataSource: { available: false }, jobs: [] });
    const bad = join(tmp(), 'bad.db');
    writeFileSync(bad, 'not a database');
    expect(readWorkbuddyOverview(14, { dbPath: bad }, NOW).dataSource.available).toBe(false);
  });
});

describe('readClaudeCodeOverview', () => {
  it('lists scheduled task names and descriptions only', () => {
    const home = tmp();
    mkdirSync(join(home, 'scheduled-tasks', 'daily-review'), { recursive: true });
    writeFileSync(join(home, 'scheduled-tasks', 'daily-review', 'SKILL.md'), '---\nname: daily-review\ndescription: "Review merged PRs"\n---\nSECRET PROMPT BODY');
    mkdirSync(join(home, 'scheduled-tasks', 'no-skill'), { recursive: true });
    const o = readClaudeCodeOverview(14, { CLAUDE_CONFIG_DIR: home }, NOW);
    expect(o.jobs).toHaveLength(1);
    expect(o.jobs[0]).toMatchObject({ name: 'daily-review', description: 'Review merged PRs', enabled: null, schedule: null });
    expect(JSON.stringify(o)).not.toContain('SECRET');
  });

  it('reports an empty list with an explanation when there is no scheduled-tasks folder', () => {
    const o = readClaudeCodeOverview(14, { CLAUDE_CONFIG_DIR: tmp() }, NOW);
    expect(o.jobs).toEqual([]);
    expect(o.dataSource.note).toContain('没有找到');
  });

  it('parses frontmatter defensively', () => {
    expect(parseFrontmatter('no frontmatter')).toEqual({});
    expect(parseFrontmatter("---\nname: 'x'\n---\n")).toEqual({ name: 'x' });
  });
});

describe('plugin registration', () => {
  it('only registers the routes of enabled sources', async () => {
    expect(enabledPluginIds({ WORKBENCH_PLUGINS: 'openclaw,workbuddy,claude-code,nope' })).toEqual(['openclaw', 'workbuddy', 'claude-code']);
    vi.stubEnv('WORKBENCH_DEMO_MODE', 'true');
    const workLog = new WorkLogService(new WorkLogStore(join(tmp(), 'w.sqlite')));
    const app = express();
    registerPlugins(app, { workLog }, { WORKBENCH_PLUGINS: 'workbuddy' });
    const server = app.listen(0);
    await new Promise<void>((r) => server.on('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const on = await fetch(`${base}/api/workbuddy/overview`);
      expect(on.status).toBe(200);
      expect((await on.json()).source).toBe('workbuddy');
      expect((await fetch(`${base}/api/claude-code/overview`)).status).toBe(404);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
