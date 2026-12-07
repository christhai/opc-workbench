import { describe, it, expect } from 'vitest';
import type { CeoOkr } from '../../types';
import { clampPct, experimentPeriod, experimentSummary, groupOkrs, periodsOf, progressTone, reviewLabel, staleLabel, statusTone } from './ceoPresentation';

const okr = (over: Partial<CeoOkr>): CeoOkr => ({ id: 'x', url: null, name: 'n', level: '目标 O', period: '26Q4', line: null, metric: '', start: null, target: null, current: null, progress: null, status: '进行中', parent: null, isExample: false, ...over });

describe('ceo presentation', () => {
  it('labels review dates and what to do about them', () => {
    expect(reviewLabel({ review: 'overdue', daysToReview: -2, reviewDate: '2026-11-01', status: '验证中' })).toEqual({ text: '已过期 2 天（2026-11-01）', tone: 'bad' });
    expect(reviewLabel({ review: 'overdue', daysToReview: 0, reviewDate: '2026-11-03', status: '已决定' })).toEqual({ text: '今天要复盘（2026-11-03）', tone: 'bad' });
    expect(reviewLabel({ review: 'soon', daysToReview: 3, reviewDate: '2026-11-06', status: '已决定' })).toEqual({ text: '3 天后复盘（2026-11-06）', tone: 'warn' });
    expect(reviewLabel({ review: 'ok', daysToReview: 30, reviewDate: '2026-12-04', status: '已决定' }).tone).toBe('muted');
    expect(reviewLabel({ review: null, daysToReview: null, reviewDate: null, status: '已决定' })).toEqual({ text: '没有复盘日期', tone: 'warn' });
    expect(reviewLabel({ review: null, daysToReview: null, reviewDate: null, status: '讨论中' })).toEqual({ text: '还没定复盘日期', tone: 'muted' });
    expect(staleLabel({ status: '讨论中', idleDays: 20 })).toBe('讨论了 20 天没动');
    expect(staleLabel({ status: '讨论中', idleDays: 3 })).toBeNull();
    expect(staleLabel({ status: '已决定', idleDays: 90 })).toBeNull();
    expect(statusTone('验证中')).toBe('warn');
    expect(statusTone('已复盘')).toBe('ok');
  });

  it('clamps progress and picks a tone', () => {
    expect([clampPct(null), clampPct(-5), clampPct(42.4), clampPct(250)]).toEqual([0, 0, 42, 100]);
    expect(progressTone(80, '进行中')).toBe('ok');
    expect(progressTone(40, '进行中')).toBe('warn');
    expect(progressTone(10, '进行中')).toBe('bad');
    expect(progressTone(null, '进行中')).toBe('muted');
    expect(progressTone(10, '达成')).toBe('ok');
    expect(progressTone(100, '放弃')).toBe('muted');
  });

  it('groups key results under their objective, averages their progress and hides examples by default', () => {
    const items = [
      okr({ id: 'o1', name: '收入' }),
      okr({ id: 'k1', level: '关键结果 KR', parent: 'o1', progress: 50 }),
      okr({ id: 'k2', level: '关键结果 KR', parent: 'o1', progress: 100 }),
      okr({ id: 'k3', level: '关键结果 KR', parent: 'o1', progress: null }),
      okr({ id: 'k4', level: '关键结果 KR', parent: null, progress: 10 }),
      okr({ id: 'ox', name: '【示例，可删】O', isExample: true }),
      okr({ id: 'o2', period: '27Q1' }),
    ];
    const all = groupOkrs(items);
    expect(all.groups.map((g) => g.objective.id)).toEqual(['o1', 'o2']);
    expect(all.groups[0]).toMatchObject({ progress: 75 });
    expect(all.groups[0].keyResults.map((k) => k.id)).toEqual(['k1', 'k2', 'k3']);
    expect(all.groups[1]).toMatchObject({ progress: null, keyResults: [] });
    expect(all.orphans.map((k) => k.id)).toEqual(['k4']);
    expect(groupOkrs(items, { includeExamples: true }).groups.map((g) => g.objective.id)).toContain('ox');
    expect(groupOkrs(items, { period: '27Q1' }).groups.map((g) => g.objective.id)).toEqual(['o2']);
    expect(periodsOf(items)).toEqual(['27Q1', '26Q4']);
  });

  it('describes experiments', () => {
    const e = { baseline: 50, target: 100, result: null, start: '2026-11-04', end: '2026-12-02' };
    expect(experimentSummary(e as never)).toBe('基线 50 → 目标 100');
    expect(experimentSummary({ baseline: null, target: null, result: null } as never)).toBe('还没有数字');
    expect(experimentPeriod(e)).toBe('11-04 ~ 12-02');
    expect(experimentPeriod({ start: '2026-11-04', end: null })).toBe('11-04 起');
    expect(experimentPeriod({ start: null, end: null })).toBe('没定周期');
  });
});
