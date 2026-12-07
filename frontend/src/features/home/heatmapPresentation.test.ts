import { describe, it, expect } from 'vitest';
import { addDays, aggregate, buildRange, buildYear, cellSizeFor, cellTitle, heatLevel, rangeOf, shiftRange, streak, weekdayIndex } from './heatmapPresentation';

const e = (date: string, hours: number, line: 'content' | 'xhs' = 'content') => ({ date, hours, line });

describe('heatmap presentation', () => {
  it('maps hours to five levels', () => {
    expect([0, 0.25, 1, 1.01, 3, 3.5, 6, 6.5, 12].map(heatLevel)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
    expect(heatLevel(-1)).toBe(0);
    expect(heatLevel(NaN)).toBe(0);
  });

  it('aggregates entries per day and per line', () => {
    const m = aggregate([e('2026-11-04', 1.5), e('2026-11-04', 0.25, 'xhs'), e('2026-11-04', 1), e('2026-11-03', 2)]);
    expect(m.get('2026-11-04')).toEqual({ hours: 2.75, count: 3, byLine: { content: 2.5, xhs: 0.25 } });
    expect(m.get('2026-11-03')).toMatchObject({ hours: 2, count: 1 });
  });

  it('computes Monday-based weekdays and day arithmetic across month ends', () => {
    expect([weekdayIndex('2026-11-02'), weekdayIndex('2026-11-08'), weekdayIndex('2026-01-01')]).toEqual([0, 6, 3]);
    expect([addDays('2026-11-30', 1), addDays('2026-03-01', -1)]).toEqual(['2026-12-01', '2026-02-28']);
  });

  it('builds a calendar-year grid: Monday-first weeks, blanks outside the year, month labels, totals and future days', () => {
    const stats = aggregate([e('2026-01-01', 2), e('2026-11-03', 7), e('2026-11-04', 1)]);
    const g = buildYear(2026, stats, '2026-11-04');
    expect(g.weeks).toHaveLength(53);
    expect(g.weeks[0].slice(0, 3)).toEqual([null, null, null]);
    expect(g.weeks[0][3]).toMatchObject({ date: '2026-01-01', hours: 2, level: 2, future: false });
    const flat = g.weeks.flat().filter((c) => c !== null);
    expect(flat).toHaveLength(365);
    expect(flat.find((c) => c!.date === '2026-11-04')).toMatchObject({ today: true, level: 1, future: false });
    expect(flat.find((c) => c!.date === '2026-11-05')).toMatchObject({ future: true, level: 0 });
    expect(g.totals).toEqual({ hours: 10, days: 3, best: { date: '2026-11-03', hours: 7 } });
    const labels = g.monthLabels.map((l) => l.label);
    expect(labels[0]).toBe('1月');
    expect(labels).toHaveLength(12);
    const cols = g.monthLabels.map((l) => l.col);
    expect(cols).toEqual([...cols].sort((a, b) => a - b));
    expect(g.weeks[g.monthLabels[10].col].some((c) => c?.date === '2026-11-01')).toBe(true);
  });

  it('finds the calendar month / quarter / half-year / year around a date', () => {
    expect(rangeOf('month', '2026-02-10')).toMatchObject({ start: '2026-02-01', end: '2026-02-28', label: '2026 年 2 月' });
    expect(rangeOf('month', '2028-02-10').end).toBe('2028-02-29');
    expect(rangeOf('quarter', '2026-11-04')).toMatchObject({ start: '2026-10-01', end: '2026-12-31', label: '2026 年第 4 季度（10–12 月）' });
    expect(rangeOf('quarter', '2026-03-31')).toMatchObject({ start: '2026-01-01', end: '2026-03-31' });
    expect(rangeOf('half', '2026-06-30')).toMatchObject({ start: '2026-01-01', end: '2026-06-30', label: '2026 年上半年（1–6 月）' });
    expect(rangeOf('half', '2026-07-01')).toMatchObject({ start: '2026-07-01', end: '2026-12-31', label: '2026 年下半年（7–12 月）' });
    expect(rangeOf('year', '2026-11-04')).toMatchObject({ start: '2026-01-01', end: '2026-12-31', label: '2026 年' });
  });

  it('steps to the previous and next period of the same kind, across year ends', () => {
    expect(shiftRange(rangeOf('month', '2026-01-15'), -1)).toMatchObject({ start: '2025-12-01', end: '2025-12-31' });
    expect(shiftRange(rangeOf('month', '2026-12-15'), 1)).toMatchObject({ start: '2027-01-01', end: '2027-01-31' });
    expect(shiftRange(rangeOf('quarter', '2026-11-04'), -1)).toMatchObject({ start: '2026-07-01', end: '2026-09-30' });
    expect(shiftRange(rangeOf('half', '2026-11-04'), 1)).toMatchObject({ start: '2027-01-01', end: '2027-06-30' });
    expect(shiftRange(rangeOf('year', '2026-11-04'), -1)).toMatchObject({ start: '2025-01-01', end: '2025-12-31' });
  });

  it('builds a grid for a month: whole Monday-first weeks, blanks outside, totals only inside', () => {
    const stats = aggregate([e('2026-10-31', 9), e('2026-11-02', 2), e('2026-11-30', 1), e('2026-12-01', 4)]);
    const g = buildRange(rangeOf('month', '2026-11-10'), stats, '2026-11-15');
    expect(g.weeks).toHaveLength(6);
    expect(g.weeks[0].filter((c) => c !== null)).toHaveLength(1);
    expect(g.weeks[0][6]).toMatchObject({ date: '2026-11-01' });
    expect(g.weeks[5].filter((c) => c !== null)).toHaveLength(1);
    expect(g.weeks.flat().filter((c) => c !== null)).toHaveLength(30);
    expect(g.totals).toEqual({ hours: 3, days: 2, best: { date: '2026-11-02', hours: 2 } });
    expect(g.monthLabels).toEqual([{ col: 0, label: '11月' }]);
    expect(g.weeks.flat().find((c) => c?.date === '2026-11-20')).toMatchObject({ future: true });
  });

  it('uses bigger cells for shorter periods', () => {
    expect([5, 6, 13, 14, 26, 53].map(cellSizeFor)).toEqual([46, 46, 34, 34, 24, 17]);
  });

  it('counts the streak up to today, or up to yesterday while today is still empty', () => {
    const s = aggregate([e('2026-11-01', 1), e('2026-11-02', 1), e('2026-11-03', 1), e('2026-10-30', 1)]);
    expect(streak(s, '2026-11-03')).toBe(3);
    expect(streak(s, '2026-11-04')).toBe(3);
    expect(streak(s, '2026-11-05')).toBe(0);
    expect(streak(new Map(), '2026-11-04')).toBe(0);
  });

  it('describes a cell for the tooltip', () => {
    const stats = aggregate([e('2026-11-04', 2, 'xhs'), e('2026-11-04', 1)]);
    const g = buildYear(2026, stats, '2026-11-04');
    const find = (d: string) => g.weeks.flat().find((c) => c?.date === d)!;
    const label = (l: string) => (l === 'xhs' ? '小红书业务' : '公众号');
    expect(cellTitle(find('2026-11-04'), label as never, stats.get('2026-11-04'))).toBe('2026-11-04 周三：3 小时，2 条（小红书业务 2h、公众号 1h）');
    expect(cellTitle(find('2026-11-03'), label as never)).toBe('2026-11-03 周二：没有记录');
    expect(cellTitle(find('2026-11-06'), label as never)).toBe('2026-11-06 周五（还没到）');
  });
});
