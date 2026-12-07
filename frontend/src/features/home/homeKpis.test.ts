import { describe, it, expect } from 'vitest';
import type { MetricView } from '../../types';
import { HOME_KPI_KEYS, formatKpi, kpiSubtitle, resolveKpiKey, selectHomeKpis, trendPoints } from './homeKpis';

const mv = (id: string, series: Array<[string, number]>): MetricView => ({
  id, label: id, line: 'content', unit: '人', source: 'auto:wechat', hint: '', higherIsBetter: true,
  latest: series.length ? { date: series[series.length - 1][0], value: series[series.length - 1][1], origin: 'auto', note: null } : null,
  previous: null, delta: null, ageDays: 0, stale: false, series: series.map(([date, value]) => ({ date, value })),
});

describe('homeKpis', () => {
  it('selects the four slots in order and marks missing ones', () => {
    const slots = selectHomeKpis([mv('zsxq_members', [['2026-10-27', 78]]), mv('wechat_followers', [])]);
    expect(slots.map((s) => s.key)).toEqual([...HOME_KPI_KEYS]);
    expect(slots.find((s) => s.key === 'zsxq_members')!.missing).toBe(false);
    expect(slots.find((s) => s.key === 'wechat_followers')!.missing).toBe(true);
    expect(slots.find((s) => s.key === 'wechat_new_yesterday')!.missing).toBe(true);
    expect(resolveKpiKey('zsxq_members')).toBe('zsxq_members');
    expect(resolveKpiKey('views')).toBe('wechat_followers');
  });

  it('builds trend points only from real snapshots in the window', () => {
    const now = new Date(2026, 9, 27, 12);
    const m = mv('wechat_followers', [['2026-09-01', 7000], ['2026-10-21', 7300], ['2026-10-27', 7392]]);
    expect(trendPoints(m, 7, now)).toEqual([{ label: '10/21', value: 7300 }, { label: '10/27', value: 7392 }]);
    expect(trendPoints(m, 30, now).map((p) => p.label)).toEqual(['10/21', '10/27']);
    expect(trendPoints(null, 7, now)).toEqual([]);
  });

  it('formats numbers and the subtitle', () => {
    expect(formatKpi(7392)).toBe('7,392');
    const slots = selectHomeKpis([mv('wechat_followers', [['2026-10-27', 7392]]), mv('zsxq_members', [['2026-10-27', 78]])]);
    expect(kpiSubtitle(slots)).toBe('公众号 7,392 位用户 · 社群 78 位在籍成员');
    expect(kpiSubtitle(selectHomeKpis([]))).toContain('刷新公众号');
  });
});
