import { describe, it, expect } from 'vitest';
import { ageText, formatDelta, formatValue, share, sparkPoints, todayKey } from './metricsPresentation';

describe('metricsPresentation', () => {
  it('formats values with units', () => {
    expect(formatValue(78, '人')).toBe('78 人');
    expect(formatValue(12345, '次')).toBe('1.2 万 次');
    expect(formatValue(199, '元')).toBe('¥199');
    expect(formatValue(1.5, '元')).toBe('¥1.50');
  });

  it('colors deltas by whether up is good', () => {
    const base = { unit: '人', previous: { date: 'd', value: 1 } };
    expect(formatDelta({ ...base, delta: 3, higherIsBetter: true })).toEqual({ text: '▲ 3 人', tone: 'good' });
    expect(formatDelta({ ...base, delta: 3, higherIsBetter: false })).toEqual({ text: '▲ 3 人', tone: 'bad' });
    expect(formatDelta({ ...base, delta: -2, higherIsBetter: false })).toEqual({ text: '▼ 2 人', tone: 'good' });
    expect(formatDelta({ ...base, delta: 0, higherIsBetter: true })).toEqual({ text: '持平', tone: 'flat' });
    expect(formatDelta({ unit: '人', previous: null, delta: null, higherIsBetter: true })).toEqual({ text: '—', tone: 'none' });
  });

  it('describes freshness', () => {
    expect(ageText({ ageDays: null, stale: true })).toEqual({ text: '未录入', tone: 'none' });
    expect(ageText({ ageDays: 0, stale: false })).toEqual({ text: '今天', tone: 'ok' });
    expect(ageText({ ageDays: 9, stale: true })).toEqual({ text: '9 天前 · 该更新了', tone: 'stale' });
  });

  it('builds sparkline points and shares', () => {
    expect(sparkPoints([])).toBe('');
    expect(sparkPoints([5, 5], 10, 10, 0)).toBe('0.0,5.0 10.0,5.0');
    expect(sparkPoints([0, 10], 10, 10, 0)).toBe('0.0,10.0 10.0,0.0');
    expect(share(2, 6976)).toBe('0.03%');
    expect(share(144, 6976)).toBe('2.1%');
    expect(share(undefined, 100)).toBe('—');
    expect(share(5, 0)).toBe('—');
    expect(todayKey(new Date(2026, 9, 7))).toBe('2026-10-07');
  });
});
