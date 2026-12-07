import { describe, it, expect } from 'vitest';
import { statusSegments, buildInsight, formatPct, ageLabel, sparkHeights, statusLabel } from './pipelinePresentation';

describe('pipelinePresentation', () => {
  it('orders status segments and computes percentages', () => {
    const seg = statusSegments({ Published: 1, Draft: 3, Custom: 1 });
    expect(seg.map((s) => s.status)).toEqual(['Draft', 'Published', 'Custom']);
    expect(seg[0].pct).toBeCloseTo(60);
    expect(statusLabel('In Review')).toBe('审核中');
    expect(statusLabel('Custom')).toBe('Custom');
  });

  it('raises the right insight level', () => {
    const base = { review: [] as never[] };
    expect(buildInsight({ ...base, totals: { total: 0, byStatus: {}, draftBacklog: 0, staleDrafts: 0, publishedRate: null } }).level).toBe('warn');
    expect(buildInsight({ ...base, totals: { total: 137, byStatus: {}, draftBacklog: 127, staleDrafts: 119, publishedRate: 0.07 } }).level).toBe('bad');
    expect(buildInsight({ ...base, totals: { total: 40, byStatus: {}, draftBacklog: 25, staleDrafts: 5, publishedRate: 0.3 } }).level).toBe('warn');
    expect(buildInsight({ ...base, totals: { total: 10, byStatus: {}, draftBacklog: 4, staleDrafts: 0, publishedRate: 0.5 } }).level).toBe('ok');
  });

  it('formats small helpers', () => {
    expect(formatPct(0.073, 1)).toBe('7.3%');
    expect(formatPct(null)).toBe('—');
    expect(ageLabel(0)).toBe('今天');
    expect(ageLabel(6)).toBe('6 天前');
    expect(sparkHeights([0, 5, 10], 50)).toEqual([2, 25, 50]);
  });
});
