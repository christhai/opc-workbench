import { describe, it, expect } from 'vitest';
import type { WeeklyReviewRow, WeeklySnapshotRow } from '../../types';
import { bucketTone, changeText, dayOfWeekIndex, hasGoals, historyRows, prevWeekStart, reviewToForm, weekRangeLabel } from './reviewPresentation';

const snap = (weekStart: string, hours: number, metrics: Record<string, number>): WeeklySnapshotRow => ({ weekStart, takenAt: '', weekHours: hours, planHours: 22, buckets: { demo: hours / 2 }, metrics });
const review = (weekStart: string, over: Partial<WeeklyReviewRow> = {}): WeeklyReviewRow => ({ weekStart, reflection: '', mainOutcome: '', secondaryOutcomes: ['', ''], notDoing: '', updatedAt: '', ...over });

describe('reviewPresentation', () => {
  it('labels weeks and finds the previous Monday', () => {
    expect(weekRangeLabel('2026-10-26')).toBe('10/26–11/1');
    expect(weekRangeLabel('2026-12-28')).toBe('12/28–1/3');
    expect(prevWeekStart('2026-10-26')).toBe('2026-10-19');
    expect(prevWeekStart('2026-01-05')).toBe('2025-12-29');
    expect(dayOfWeekIndex('2026-10-26', '2026-10-26')).toBe(1);
    expect(dayOfWeekIndex('2026-11-01', '2026-10-26')).toBe(7);
  });

  it('tones the plan vs actual bars; "low" only late in the week', () => {
    const b = (pct: number | null, actual = 1, bucket = 'demo') => ({ bucket, planned: 5, actual, pct });
    expect(bucketTone(b(100), 3)).toBe('ok');
    expect(bucketTone(b(130), 3)).toBe('warn');
    expect(bucketTone(b(250), 3)).toBe('bad');
    expect(bucketTone(b(20), 3)).toBe('ok');
    expect(bucketTone(b(20), 5)).toBe('low');
    expect(bucketTone(b(null), 5)).toBe('none');
    expect(bucketTone({ bucket: 'unplanned', planned: 0, actual: 1, pct: null }, 2)).toBe('warn');
    expect(bucketTone({ bucket: 'unplanned', planned: 0, actual: 0, pct: null }, 2)).toBe('none');
  });

  it('colors a weekly change by whether up is good', () => {
    expect(changeText({ weekChange: 108, unit: '人', higherIsBetter: true })).toEqual({ text: '▲ 108 人', tone: 'good' });
    expect(changeText({ weekChange: 3, unit: '笔', higherIsBetter: false })).toEqual({ text: '▲ 3 笔', tone: 'bad' });
    expect(changeText({ weekChange: -2, unit: '人', higherIsBetter: false })).toEqual({ text: '▼ 2 人', tone: 'good' });
    expect(changeText({ weekChange: 0, unit: '人', higherIsBetter: true }).tone).toBe('flat');
    expect(changeText({ weekChange: null, unit: '人', higherIsBetter: true })).toEqual({ text: '—', tone: 'none' });
  });

  it('builds the history newest first with deltas against the previous week and the matching review', () => {
    const rows = historyRows(
      [snap('2026-10-19', 12, { wechat_followers: 7300 }), snap('2026-10-26', 23, { wechat_followers: 7416, zsxq_income_month: 158.4 })],
      [review('2026-10-26', { mainOutcome: '上线续期优惠' })],
    );
    expect(rows.map((r) => r.weekStart)).toEqual(['2026-10-26', '2026-10-19']);
    expect(rows[0].deltas).toEqual({ wechat_followers: 116, zsxq_income_month: null });
    expect(rows[1].deltas).toEqual({ wechat_followers: null });
    expect(rows[0].review?.mainOutcome).toBe('上线续期优惠');
    expect(rows[1].review).toBeNull();
    expect(historyRows([], [])).toEqual([]);
  });

  it('turns a saved review into form fields and detects goals', () => {
    expect(reviewToForm(undefined)).toEqual({ reflection: '', mainOutcome: '', secondaryOutcomes: ['', ''], notDoing: '' });
    expect(reviewToForm(review('2026-10-26', { reflection: 'r', secondaryOutcomes: ['a', ''] })).secondaryOutcomes).toEqual(['a', '']);
    expect(hasGoals(undefined)).toBe(false);
    expect(hasGoals(review('x'))).toBe(false);
    expect(hasGoals(review('x', { notDoing: '不做 X' }))).toBe(true);
  });
});
