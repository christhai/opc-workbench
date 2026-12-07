import { describe, it, expect } from 'vitest';
import { channelStatItems, buildWeeklyPayload, emptyForm, formatLeadsPerHour, formatVisitRate, hoursProgress, localDay, scheduleLabel, taskLabel, weekLabel } from './projectPresentation';

describe('project presentation', () => {
  it('describes where the project is in its schedule', () => {
    expect(scheduleLabel({ start: null, end: null, weekNumber: null, daysLeft: null, started: false }, 6)).toBe('还没开始');
    expect(scheduleLabel({ start: '2026-11-09', end: '2026-12-21', weekNumber: null, daysLeft: null, started: false }, 6)).toBe('计划 2026-11-09 开始');
    expect(scheduleLabel({ start: '2026-11-02', end: '2026-12-14', weekNumber: 3, daysLeft: 26, started: true }, 6)).toBe('第 3 / 6 周 · 还剩 26 天（2026-11-02 ~ 2026-12-14）');
    expect(scheduleLabel({ start: '2026-11-02', end: '2026-12-14', weekNumber: 8, daysLeft: 0, started: true }, 6)).toBe('周期已结束（2026-11-02 ~ 2026-12-14）');
  });

  it('formats the two ratios and the hours budget', () => {
    expect(formatLeadsPerHour(null)).toBe('—');
    expect(formatLeadsPerHour(0.5)).toBe('0.5 个咨询 / 小时');
    expect(formatVisitRate(2)).toBe('2%（每 100 次曝光 2 次产品访问）');
    expect(hoursProgress({ totals: { posts: 0, hours: 6, impressions: 0, visits: 0, leads: 0 }, hoursBudget: 12 })).toEqual({ pct: 50, tone: 'ok' });
    expect(hoursProgress({ totals: { posts: 0, hours: 10, impressions: 0, visits: 0, leads: 0 }, hoursBudget: 12 })).toEqual({ pct: 83, tone: 'warn' });
    expect(hoursProgress({ totals: { posts: 0, hours: 15, impressions: 0, visits: 0, leads: 0 }, hoursBudget: 12 })).toEqual({ pct: 100, tone: 'bad' });
    expect(taskLabel({ total: 7, done: 2, doing: 1, todo: 4 })).toBe('2 / 7 个任务完成，1 个进行中');
    expect(taskLabel(null)).toBe('任务进度读取不到');
    expect(weekLabel('2026-11-02')).toBe('11/02 起');
  });

  it('lists the channel stats that exist, formatted', () => {
    const s = { source: '小红书创作中心', date: '2026-11-04', period: null, followers: 116, impressions: 7949, views: 874, ctrPct: 11.6, likes: null, collects: 37, comments: 0, shares: null, netFollowers: 13, profileVisits: 23 };
    expect(channelStatItems(s).map((i) => `${i.label} ${i.value}`)).toEqual(['曝光 7,949', '观看 874', '封面点击率 11.6%', '收藏 37', '评论 0', '主页访客 23', '净涨粉 +13', '粉丝总数 116']);
    expect(channelStatItems({ ...s, netFollowers: -2 }).find((i) => i.label === '净涨粉')!.value).toBe('-2');
  });

  it('builds the weekly payload from the form, only with the numbers that were filled in', () => {
    const f = { ...emptyForm('2026-11-04'), posts: '3', hours: ' 2.5 ', leads: '0', note: ' 第一周 ' };
    expect(buildWeeklyPayload(f)).toEqual({ body: { posts: 3, hours: 2.5, leads: 0, date: '2026-11-04', note: '第一周' } });
    expect(buildWeeklyPayload(emptyForm('2026-11-04'))).toEqual({ error: '至少填一个数字' });
    expect(buildWeeklyPayload({ ...emptyForm('2026-11-04'), posts: 'abc' })).toEqual({ error: '发布条数要填 0 或正数' });
    expect(buildWeeklyPayload({ ...emptyForm('2026-11-04'), hours: '-1' })).toEqual({ error: '制作工时要填 0 或正数' });
    expect(localDay(new Date(2026, 10, 4, 23, 30))).toBe('2026-11-04');
  });
});
