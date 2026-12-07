import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectError, ProjectsService, ProjectsStore, xhsChannelStats, addDays, computeProject, computeRatios, computeTotals, loadProjectDefs, weekStartOf, type ProjectDef, type WeeklyRow } from '../src/services/projects';
import { WorkLogStore } from '../src/services/workLog';

const def: ProjectDef = { id: 'xhs', product: 'xhs', name: '小红书', channel: '小红书', positioning: 'p', startDate: null, weeks: 6, postsPerWeek: 3, hoursBudget: 12, hoursBudgetWeeks: 4, leadsTarget: null, epicPageId: 'epic-1', links: {} };
const row = (weekStart: string, over: Partial<WeeklyRow> = {}): WeeklyRow => ({ weekStart, posts: 3, hours: 2, impressions: 1000, visits: 20, leads: 0, note: null, ...over });
const at = (key: string, hour = 12) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, hour, 0, 0); };

describe('week helpers', () => {
  it('finds the Monday of a week and adds days across month ends', () => {
    expect(weekStartOf('2026-11-04')).toBe('2026-11-02');
    expect(weekStartOf('2026-11-02')).toBe('2026-11-02');
    expect(weekStartOf('2026-11-08')).toBe('2026-11-02');
    expect(weekStartOf('2026-11-09')).toBe('2026-11-09');
    expect(addDays('2026-11-30', 7)).toBe('2026-12-07');
    expect(addDays('2026-11-02', -7)).toBe('2026-10-26');
  });
});

describe('totals and ratios', () => {
  it('sums the weeks and computes leads per hour and the visit rate', () => {
    const rows = [row('2026-11-02', { hours: 2.5, impressions: 1000, visits: 30, leads: 1 }), row('2026-11-09', { hours: 3.5, impressions: 3000, visits: 50, leads: 2 })];
    const t = computeTotals(rows);
    expect(t).toEqual({ posts: 6, hours: 6, impressions: 4000, visits: 80, leads: 3 });
    expect(computeRatios(t)).toEqual({ leadsPerHour: 0.5, visitRate: 2 });
    expect(computeRatios({ posts: 0, hours: 0, impressions: 0, visits: 0, leads: 3 })).toEqual({ leadsPerHour: null, visitRate: null });
  });
});

describe('computeProject', () => {
  it('has not started until there is a first week (or a start date)', () => {
    const v = computeProject(def, [], null, at('2026-11-04'));
    expect(v.schedule).toMatchObject({ start: null, started: false, weekNumber: null });
    expect(v.alerts.map((a) => a.level)).toEqual(['info']);
    const planned = computeProject({ ...def, startDate: '2026-11-09' }, [], null, at('2026-11-04'));
    expect(planned.schedule).toMatchObject({ start: '2026-11-09', started: false });
    expect(planned.alerts[0].text).toContain('计划从 2026-11-09 开始');
  });

  it('counts weeks from the first entry, and reports days left', () => {
    const v = computeProject(def, [row('2026-11-02')], null, at('2026-11-18'));
    expect(v.schedule).toMatchObject({ start: '2026-11-02', end: '2026-12-14', weekNumber: 3, started: true });
    expect(v.schedule.daysLeft).toBe(26);
    expect(v.weekly[0].weekStart).toBe('2026-11-02');
  });

  it('nags about a missing last week and about posting fewer than planned', () => {
    const v = computeProject(def, [row('2026-11-02')], null, at('2026-11-18'));
    expect(v.alerts.map((a) => a.text).join('|')).toContain('上周（2026-11-09 那一周）');
    const w = computeProject(def, [row('2026-11-02', { posts: 3 }), row('2026-11-09', { posts: 2 })], null, at('2026-11-18'));
    expect(w.alerts.some((a) => a.text.includes('上周只发了 2 条'))).toBe(true);
    const ok = computeProject(def, [row('2026-11-02'), row('2026-11-09')], null, at('2026-11-18'));
    expect(ok.alerts).toEqual([]);
  });

  it('warns near the hours budget and says stop when it is exceeded', () => {
    const near = computeProject(def, [row('2026-11-02', { hours: 5 }), row('2026-11-09', { hours: 5 })], null, at('2026-11-12'));
    expect(near.alerts.find((a) => a.text.includes('接近止损线'))?.level).toBe('warn');
    const over = computeProject(def, [row('2026-11-02', { hours: 6 }), row('2026-11-09', { hours: 7 })], null, at('2026-11-12'));
    expect(over.alerts.find((a) => a.text.includes('超过止损线'))?.level).toBe('bad');
    const lateHours = computeProject(def, [row('2026-11-02', { hours: 2 }), row('2026-12-07', { hours: 20 })], null, at('2026-12-07'));
    expect(lateHours.alerts.some((a) => a.text.includes('超过止损线'))).toBe(false);
  });

  it('says to change positioning, not add effort, when there is still no lead after the budget weeks', () => {
    const rows = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'].map((w) => row(w, { hours: 2 }));
    const none = computeProject(def, rows, null, at('2026-12-02'));
    expect(none.alerts.find((a) => a.level === 'bad')?.text).toContain('先改定位，不要加投入');
    const some = computeProject(def, rows.map((r, i) => (i === 1 ? { ...r, leads: 1 } : r)), null, at('2026-12-02'));
    expect(some.alerts.some((a) => a.text.includes('先改定位'))).toBe(false);
  });

  it('warns when the leads are below the target after the budget weeks, but not before', () => {
    const withTarget = { ...def, leadsTarget: 2 };
    const rows = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'].map((w, i) => row(w, { hours: 2, leads: i === 1 ? 1 : 0 }));
    const late = computeProject(withTarget, rows, null, at('2026-12-02'));
    expect(late.leadsTarget).toBe(2);
    expect(late.alerts.find((a) => a.text.includes('低于目标 2 个'))?.level).toBe('warn');
    expect(computeProject(withTarget, rows, null, at('2026-11-25')).alerts.some((a) => a.text.includes('低于目标'))).toBe(false);
    const met = computeProject(withTarget, rows.map((r, i) => (i === 3 ? { ...r, leads: 1 } : r)), null, at('2026-12-02'));
    expect(met.alerts.some((a) => a.text.includes('低于目标'))).toBe(false);
    expect(computeProject(def, rows, null, at('2026-12-02')).alerts.some((a) => a.text.includes('低于目标'))).toBe(false);
  });

  it('announces the last week and the end of the plan', () => {
    const rows = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'].map((w) => row(w, { leads: 1, hours: 1 }));
    expect(computeProject(def, rows, null, at('2026-12-09')).alerts.some((a) => a.text.includes('最后一周'))).toBe(true);
    const done = computeProject(def, rows, null, at('2026-12-16'));
    expect(done.alerts.find((a) => a.text.includes('已结束'))?.level).toBe('bad');
  });

  it('reminds you on Sunday to record this week', () => {
    const v = computeProject(def, [row('2026-11-02'), row('2026-11-09')], null, at('2026-11-22'));
    expect(v.alerts.some((a) => a.text.includes('今天是周日'))).toBe(true);
    expect(computeProject(def, [row('2026-11-02'), row('2026-11-09')], null, at('2026-11-15')).alerts.some((a) => a.text.includes('今天是周日'))).toBe(false);
  });
});

describe('service', () => {
  let dir: string;
  let store: WorkLogStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'proj-'));
    store = new WorkLogStore(join(dir, 'w.sqlite'));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('records a week (any day of it), merges later edits and keeps other weeks', async () => {
    const svc = new ProjectsService([def], new ProjectsStore(store), async () => ({ total: 7, done: 1, doing: 1, todo: 5 }));
    const now = at('2026-11-12');
    let v = await svc.recordWeekly('xhs', { date: '2026-11-04', posts: 3, hours: '2.5', impressions: 800, visits: 12, leads: 1, note: ' 第一周 ' }, now);
    expect(v.weekly).toEqual([{ weekStart: '2026-11-02', posts: 3, hours: 2.5, impressions: 800, visits: 12, leads: 1, note: '第一周' }]);
    expect(v.tasks).toEqual({ total: 7, done: 1, doing: 1, todo: 5 });
    v = await svc.recordWeekly('xhs', { date: '2026-11-06', leads: 2 }, now);
    expect(v.weekly[0]).toMatchObject({ posts: 3, hours: 2.5, leads: 2, note: '第一周' });
    v = await svc.recordWeekly('xhs', { posts: 3, hours: 3 }, now);
    expect(v.weekly.map((w) => w.weekStart)).toEqual(['2026-11-09', '2026-11-02']);
    expect(v.totals).toMatchObject({ posts: 6, hours: 5.5, leads: 2 });
  });

  it('rejects bad input', async () => {
    const svc = new ProjectsService([def], new ProjectsStore(store));
    const now = at('2026-11-12');
    const code = async (input: Record<string, unknown>, id = 'xhs') => svc.recordWeekly(id, input, now).catch((e: ProjectError) => e.code);
    expect(await code({ posts: 1 }, 'nope')).toBe('NOT_FOUND');
    expect(await code({})).toBe('EMPTY');
    expect(await code({ posts: -1 })).toBe('BAD_NUMBER');
    expect(await code({ hours: 100 })).toBe('BAD_NUMBER');
    expect(await code({ leads: 'abc' })).toBe('BAD_NUMBER');
    expect(await code({ posts: 1, date: '11/04' })).toBe('BAD_DATE');
    expect(await code({ posts: 1, date: '2026-11-30' })).toBe('FUTURE_WEEK');
    expect(await svc.getProjects(now).then((p) => p[0].weekly)).toEqual([]);
  });

  it('still works when Notion tasks cannot be read', async () => {
    const svc = new ProjectsService([def], new ProjectsStore(store), async () => { throw new Error('notion down'); });
    expect((await svc.getProjects(at('2026-11-12')))[0].tasks).toBeNull();
  });

  it('loads project definitions with sane defaults and ignores broken files', () => {
    const file = join(dir, 'projects.json');
    writeFileSync(file, JSON.stringify({ projects: [{ id: 'a', name: 'A', startDate: '2026-11-09', weeks: 'x' }, { name: 'no id' }] }));
    expect(loadProjectDefs(file)).toEqual([{ id: 'a', product: null, name: 'A', channel: '', positioning: '', startDate: '2026-11-09', weeks: 6, postsPerWeek: 3, hoursBudget: 12, hoursBudgetWeeks: 4, leadsTarget: null, epicPageId: null, links: {} }]);
    writeFileSync(file, 'not json');
    expect(loadProjectDefs(file)).toEqual([]);
    expect(loadProjectDefs(join(dir, 'missing.json'))).toEqual([]);
  });
});

describe('channel stats', () => {
  const rows: Record<string, { date: string; value: number; note: string | null }> = {
    xhs_impressions_7d: { date: '2026-11-04', value: 7949, note: '统计周期 10-27 至 11-02，数据更新于 2026-11-03 17:00' },
    xhs_views_7d: { date: '2026-11-04', value: 874, note: null },
    xhs_followers: { date: '2026-11-04', value: 116, note: null },
    xhs_net_followers_7d: { date: '2026-11-04', value: 13, note: null },
  };

  it('builds the xiaohongshu stats from the auto-collected metrics, or null when nothing was collected', () => {
    expect(xhsChannelStats(() => undefined)).toBeNull();
    const s = xhsChannelStats((m) => rows[m])!;
    expect(s).toMatchObject({ source: '小红书创作中心', date: '2026-11-04', impressions: 7949, views: 874, followers: 116, netFollowers: 13, likes: null, profileVisits: null });
    expect(s.period).toContain('统计周期 10-27 至 11-02');
    expect(xhsChannelStats((m) => (m === 'xhs_followers' ? rows[m] : undefined))).toMatchObject({ followers: 116, impressions: null, period: null });
  });

  it('shows them on the project view', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'proj-ch-'));
    const store = new WorkLogStore(join(dir, 'w.sqlite'));
    try {
      const svc = new ProjectsService([def], new ProjectsStore(store), async () => null, (channel) => (channel === '小红书' ? xhsChannelStats((m) => rows[m]) : null));
      expect((await svc.getProjects(at('2026-11-12')))[0].channelStats?.impressions).toBe(7949);
      const other = new ProjectsService([{ ...def, channel: 'B站' }], new ProjectsStore(store), async () => null, (channel) => (channel === '小红书' ? xhsChannelStats((m) => rows[m]) : null));
      expect((await other.getProjects(at('2026-11-12')))[0].channelStats).toBeNull();
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
