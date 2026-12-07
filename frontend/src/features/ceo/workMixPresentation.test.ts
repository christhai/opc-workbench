import { describe, it, expect } from 'vitest';
import type { WorkMixRow } from '../../types';
import { barPct, dueLabel, fmtHours, share, summaryLine, topByHours, trackingNote, windowHours } from './workMixPresentation';

const row = (sub: string, h: [number, number, number], d: [number, number, number] = [0, 0, 0]): WorkMixRow => ({
  sub, total: 0, done: 0, inProgress: 0, todo: 0, doneIn: { week: d[0], d30: d[1], quarter: d[2] }, hours: { week: h[0], d30: h[1], quarter: h[2] }, tasks: { inProgress: [], todo: [], done: [] },
});

describe('work mix presentation', () => {
  it('sums hours, finds the biggest category and describes the window', () => {
    const rows = [row('产品研发', [6, 12, 20], [2, 5, 7]), row('内容运营', [3, 6, 6], [1, 1, 2]), row('平台运维', [0, 0, 0])];
    expect(windowHours(rows, 'week')).toBe(9);
    expect(topByHours(rows, 'week')).toEqual({ sub: '产品研发', hours: 6, pct: 67 });
    expect(summaryLine({ rows }, 'week')).toBe('本周共 9h，最多的是「产品研发」6h（67%）；完成了 3 件任务。');
    expect(summaryLine({ rows }, 'quarter')).toBe('本季度共 26h，最多的是「产品研发」20h（77%）；完成了 9 件任务。');
  });

  it('says so when there are no hours yet', () => {
    const rows = [row('产品研发', [0, 0, 0], [1, 1, 1])];
    expect(topByHours(rows, 'week')).toBeNull();
    expect(summaryLine({ rows }, 'week')).toBe('本周还没有可对应的工时记录；完成了 1 件任务（完成情况从工作台开始记录后累积）。');
  });

  it('formats hours, shares and bar widths', () => {
    expect([fmtHours(2), fmtHours(2.25), fmtHours(0)]).toEqual(['2h', '2.3h', '0h']);
    expect([share(1, 3), share(0, 0), share(5, 5)]).toEqual([33, 0, 100]);
    expect([barPct(5, 10), barPct(0.1, 100), barPct(0, 10), barPct(3, 0)]).toEqual([50, 3, 0, 0]);
  });

  it('labels due dates relative to today', () => {
    const today = '2026-11-04';
    expect([dueLabel('2026-11-03', today), dueLabel('2026-11-04', today), dueLabel('2026-11-10', today), dueLabel(null, today)]).toEqual([
      { text: '已过期 1 天', tone: 'bad' }, { text: '今天到期', tone: 'bad' }, { text: '11-10 到期', tone: 'muted' }, null,
    ]);
    expect(dueLabel('2026-11-06', today)).toEqual({ text: '2 天后到期', tone: 'warn' });
  });

  it('explains when completion tracking started', () => {
    expect(trackingNote('2026-11-04T10:00:00.000Z')).toContain('从 2026-11-04 开始记录');
    expect(trackingNote(null)).toContain('还没有开始记录');
  });
});
