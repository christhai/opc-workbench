import { describe, it, expect } from 'vitest';
import type { WorkEntry, WorkLine } from '../../types';
import { LINE_LABEL, LINE_ORDER, addDays, defaultEntryDate, boardInsights, budgetRows, dailySeries, fmtHours, sumRange, weekStartKey, weekSummary } from './worklogPresentation';

let id = 0;
const e = (date: string, line: WorkLine, hours: number): WorkEntry => ({ id: ++id, date, line, type: '产品研发', hours, note: '', outcome: null, createdAt: '' });
const plan = { content: 6.5, xhs: 6.5, demo: 5, reserve: 2, agent: 2 };
const wed = '2026-10-28'; // Wednesday; week starts Monday 2026-10-26

describe('dates', () => {
  it('finds the Monday of the week and adds days across month ends', () => {
    expect(weekStartKey('2026-10-28')).toBe('2026-10-26');
    expect(weekStartKey('2026-10-26')).toBe('2026-10-26');
    expect(weekStartKey('2026-11-01')).toBe('2026-10-26');
    expect(addDays('2026-10-30', 3)).toBe('2026-11-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('formats hours compactly', () => {
    expect(fmtHours(4)).toBe('4h');
    expect(fmtHours(2.5)).toBe('2.5h');
    expect(fmtHours(0.25)).toBe('0.25h');
    expect(fmtHours(0)).toBe('0h');
  });
});

describe('defaultEntryDate', () => {
  it('counts the small hours as the previous day', () => {
    expect(defaultEntryDate(new Date(2026, 9, 28, 0, 21))).toBe('2026-10-27');
    expect(defaultEntryDate(new Date(2026, 9, 28, 3, 59))).toBe('2026-10-27');
    expect(defaultEntryDate(new Date(2026, 9, 28, 4, 0))).toBe('2026-10-28');
    expect(defaultEntryDate(new Date(2026, 9, 28, 22, 30))).toBe('2026-10-28');
    expect(defaultEntryDate(new Date(2026, 10, 1, 1, 0))).toBe('2026-10-31');
    expect(defaultEntryDate(new Date(2027, 0, 1, 2, 0))).toBe('2026-12-31');
  });
});

describe('aggregation', () => {
  const entries = [e('2026-10-27', 'demo', 4), e('2026-10-26', 'infra', 2.5), e('2026-10-25', 'other', 3), e('2026-10-28', 'content', 1), e('2026-10-28', 'other', 0.5)];

  it('sums ranges and builds the weekly summary', () => {
    expect(sumRange(entries, '2026-10-26', '2026-11-01')).toBe(8);
    expect(sumRange(entries, '2026-10-26', '2026-11-01', (x) => x.line === 'demo')).toBe(4);
    const s = weekSummary(entries, wed);
    expect(s).toEqual({ thisWeek: 8, lastWeek: 3, daysLogged: 3, todayHours: 1.5 });
  });

  it('builds a contiguous daily series with per-line hours', () => {
    const d = dailySeries(entries, 4, wed);
    expect(d.map((x) => x.date)).toEqual(['2026-10-25', '2026-10-26', '2026-10-27', '2026-10-28']);
    expect(d[0].byLine.other).toBe(3);
    expect(d[3].total).toBe(1.5);
    expect(d[3].label).toBe('10/28');
  });

  it('maps lines into plan buckets and flags over/under use', () => {
    const rows = budgetRows([e('2026-10-27', 'demo', 8), e('2026-10-26', 'content', 2), e('2026-10-27', 'content', 1), e('2026-10-26', 'other', 1)], plan, '2026-10-26', wed);
    const by = Object.fromEntries(rows.map((r) => [r.bucket, r]));
    expect(by.demo).toMatchObject({ planned: 5, actual: 8, tone: 'bad' });
    expect(by.content).toMatchObject({ actual: 3, tone: 'ok' });
    expect(by.xhs).toMatchObject({ actual: 0, tone: 'ok' });
    expect(by.unplanned).toMatchObject({ actual: 1, tone: 'warn' });
    const late = budgetRows([e('2026-10-27', 'demo', 1)], plan, '2026-10-26', '2026-10-31');
    expect(late.find((r) => r.bucket === 'xhs')!.tone).toBe('low');
    expect(late.some((r) => r.bucket === 'unplanned')).toBe(false);
    const warn = budgetRows([e('2026-10-27', 'infra', 2.6)], plan, '2026-10-26', wed);
    expect(warn.find((r) => r.bucket === 'reserve')!.tone).toBe('warn');
  });

  it('puts 示例产品 in its own bucket (not in the content bucket)', () => {
    const rows = budgetRows([e('2026-10-27', 'demo', 2), e('2026-10-27', 'xhs', 1)], plan, '2026-10-26', wed);
    const by = Object.fromEntries(rows.map((r) => [r.bucket, r]));
    expect(by.demo).toMatchObject({ planned: 5, actual: 2 });
    expect(by.xhs).toMatchObject({ actual: 1 });
    expect(by.content).toMatchObject({ actual: 0 });
    expect(LINE_ORDER).toContain('demo');
    expect(LINE_LABEL.demo).toBe('示例产品');
  });

  it('puts AI agent learning in its own bucket with its own budget', () => {
    const rows = budgetRows([e('2026-10-27', 'agent', 3.5), e('2026-10-26', 'infra', 1)], plan, '2026-10-26', wed);
    const by = Object.fromEntries(rows.map((r) => [r.bucket, r]));
    expect(by.agent).toMatchObject({ label: 'AI 学习与实践', planned: 2, actual: 3.5, tone: 'bad' });
    expect(by.reserve).toMatchObject({ label: '自动化与工具', planned: 2, actual: 1, tone: 'ok' });
    expect(rows.some((r) => r.bucket === 'unplanned')).toBe(false);
    expect(LINE_LABEL.agent).toBe('AI 学习与实践');
    expect(LINE_LABEL.infra).toBe('自动化与工具');
    expect(LINE_ORDER).toContain('agent');
    const text = boardInsights(rows, { thisWeek: 4.5, lastWeek: 0, daysLogged: 2, todayHours: 0 });
    expect(text[0]).toContain('AI 学习与实践');
  });

  it('writes plain-language insights', () => {
    expect(boardInsights([], { thisWeek: 0, lastWeek: 0, daysLogged: 0, todayHours: 0 })[0]).toContain('还没有记录');
    const rows = budgetRows([e('2026-10-27', 'demo', 8), e('2026-10-26', 'infra', 4)], plan, '2026-10-26', wed);
    const text = boardInsights(rows, { thisWeek: 12, lastWeek: 0, daysLogged: 2, todayHours: 0 });
    expect(text.length).toBeLessThanOrEqual(3);
    expect(text[0]).toContain('示例产品');
    expect(text.join(' ')).toContain('超出计划');
    expect(text.join(' ')).toContain('公众号业务');
  });
});
