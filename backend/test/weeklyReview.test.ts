import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Report } from '../src/services/agentReport';
import { WeeklyReviewService, snapshotFromReport, validateReview } from '../src/services/weeklyReview';
import { WorkLogError, WorkLogStore } from '../src/services/workLog';

const now = new Date(2026, 9, 29, 12).getTime(); // Thursday; week starts Monday 2026-10-26
const code = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return (e as WorkLogError).code; } };

const report = (weekStart: string, over: Partial<Record<string, unknown>> = {}): Report => ({
  type: 'weekly', generatedAt: '2026-10-29T10:00:00.000Z', today: '2026-10-29', weekStart, attention: [], errors: {}, text: '',
  sections: {
    work: { weekStart, weekHours: 23, planHours: 22, buckets: [{ bucket: 'xhs', actual: 8 }, { bucket: 'agent', actual: 5 }] },
    metrics: { lines: { content: { label: 'x', metrics: [{ id: 'wechat_followers', value: 7416 }, { id: 'zsxq_topics', value: 472 }, { id: 'zsxq_income_month', value: 158.4 }] }, xhs: { label: 'y', metrics: [{ id: 'xhs_followers', value: 75 }] } } },
    ...over,
  },
});

describe('validateReview', () => {
  it('trims, limits length and always yields two secondary slots', () => {
    const v = validateReview({ reflection: '  学到了  ', mainOutcome: 'x'.repeat(900), secondaryOutcomes: ['a'], notDoing: 5 });
    expect(v.reflection).toBe('学到了');
    expect(v.mainOutcome).toHaveLength(400);
    expect(v.secondaryOutcomes).toEqual(['a', '']);
    expect(v.notDoing).toBe('');
    expect(validateReview({}).secondaryOutcomes).toEqual(['', '']);
    expect(validateReview({ secondaryOutcomes: ['a', 'b', 'c'] }).secondaryOutcomes).toEqual(['a', 'b']);
  });
});

describe('snapshotFromReport', () => {
  it('keeps only hours per bucket and the selected key metrics', () => {
    expect(snapshotFromReport(report('2026-10-26'))).toEqual({
      weekStart: '2026-10-26', takenAt: '2026-10-29T10:00:00.000Z', weekHours: 23, planHours: 22,
      buckets: { xhs: 8, agent: 5 }, metrics: { wechat_followers: 7416, zsxq_income_month: 158.4, xhs_followers: 75 },
    });
  });
  it('returns null without a work section', () => {
    expect(snapshotFromReport(report('2026-10-26', { work: undefined }))).toBeNull();
  });
});

describe('WeeklyReviewService', () => {
  let dir: string;
  let store: WorkLogStore;
  let svc: WeeklyReviewService;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'review-'));
    store = new WorkLogStore(join(dir, 'w.sqlite'));
    svc = new WeeklyReviewService(store);
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('saves and updates a review per week, newest first', () => {
    svc.put('2026-10-19', { reflection: '上周', mainOutcome: 'A' }, now);
    const r = svc.put('2026-10-26', { reflection: '词典投入过多', mainOutcome: '上线续期优惠', secondaryOutcomes: ['修周报', '写 1 篇文章'], notDoing: '不再改工作台样式' }, now);
    expect(r).toMatchObject({ weekStart: '2026-10-26', mainOutcome: '上线续期优惠', secondaryOutcomes: ['修周报', '写 1 篇文章'], notDoing: '不再改工作台样式' });
    svc.put('2026-10-26', { reflection: '改过了', mainOutcome: '上线续期优惠' }, now + 1000);
    const list = svc.list();
    expect(list.map((x) => x.weekStart)).toEqual(['2026-10-26', '2026-10-19']);
    expect(list[0]).toMatchObject({ reflection: '改过了', secondaryOutcomes: ['', ''], notDoing: '' });
  });

  it('only accepts Mondays that are not in the future', () => {
    expect(code(() => svc.put('2026-10-27', {}, now))).toBe('BAD_WEEK');
    expect(code(() => svc.put('2026-11-02', {}, now))).toBe('BAD_WEEK');
    expect(code(() => svc.put('abc', {}, now))).toBe('BAD_WEEK');
    expect(code(() => svc.put('2020-01-06', {}, now))).toBe('BAD_WEEK');
    expect(code(() => svc.put('2026-10-26', {}, now))).toBeNull();
  });

  it('keeps one snapshot per week (the latest wins) and lists them newest first', () => {
    svc.recordSnapshot(report('2026-10-19'));
    svc.recordSnapshot(report('2026-10-26'));
    const later = report('2026-10-26');
    (later.sections.work as { weekHours: number }).weekHours = 30;
    later.generatedAt = '2026-10-30T10:00:00.000Z';
    svc.recordSnapshot(later);
    const s = svc.snapshots();
    expect(s.map((x) => [x.weekStart, x.weekHours])).toEqual([['2026-10-26', 30], ['2026-10-19', 23]]);
    expect(svc.recordSnapshot(report('2026-10-26', { work: undefined }))).toBeNull();
  });
});
