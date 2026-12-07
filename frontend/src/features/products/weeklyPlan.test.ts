import { describe, it, expect } from 'vitest';
import { DEFAULT_PLAN, PLAN_MAX, bumpHours, clampHours, isDefaultPlan, parsePlan, planTotal, rankByHours, reconcilePlan, setHours } from './weeklyPlan';

describe('weeklyPlan', () => {
  it('has sensible defaults (26 hours a week, 2 of them for learning AI agents)', () => {
    expect(DEFAULT_PLAN).toEqual({ content: 10, xhs: 8, demo: 4, reserve: 2, agent: 2 });
    expect(planTotal(DEFAULT_PLAN)).toBe(26);
    expect(DEFAULT_PLAN.agent).toBe(2);
    expect(isDefaultPlan(DEFAULT_PLAN)).toBe(true);
  });

  it('clamps and rounds hours to half-hour steps', () => {
    expect(clampHours(3.2)).toBe(3);
    expect(clampHours(3.3)).toBe(3.5);
    expect(clampHours(-4)).toBe(0);
    expect(clampHours(999)).toBe(PLAN_MAX);
    expect(clampHours('abc', 7)).toBe(7);
    expect(setHours(DEFAULT_PLAN, 'demo', 8.3).demo).toBe(8.5);
    expect(bumpHours(DEFAULT_PLAN, 'reserve', 0.5).reserve).toBe(2.5);
    expect(bumpHours(DEFAULT_PLAN, 'reserve', -5).reserve).toBe(0);
    expect(isDefaultPlan(setHours(DEFAULT_PLAN, 'demo', 6))).toBe(false);
  });

  it('parses stored JSON defensively', () => {
    expect(parsePlan(null)).toEqual(DEFAULT_PLAN);
    expect(parsePlan('not json')).toEqual(DEFAULT_PLAN);
    expect(parsePlan(JSON.stringify({ content: 10, demo: 'x', xhs: -3, reserve: 99 }))).toEqual({ content: 10, xhs: 0, demo: 4, reserve: PLAN_MAX, agent: 2 });
    expect(parsePlan(JSON.stringify({ content: '' }))).toEqual(DEFAULT_PLAN);
  });

  it('keeps a plan saved before the agent field existed and adds the default for it', () => {
    const old = JSON.stringify({ content: 8, xhs: 5, demo: 4, reserve: 3 });
    expect(parsePlan(old)).toEqual({ content: 8, xhs: 5, demo: 4, reserve: 3, agent: 2 });
    expect(parsePlan(JSON.stringify({ agent: 4.2 })).agent).toBe(4);
  });

  it('ranks products by hours and keeps a stable order for ties', () => {
    expect(rankByHours(DEFAULT_PLAN)).toEqual(['content', 'xhs', 'demo']);
    expect(rankByHours({ ...DEFAULT_PLAN, demo: 3 })).toEqual(['content', 'xhs', 'demo']);
    expect(rankByHours({ ...DEFAULT_PLAN, demo: 9 })).toEqual(['content', 'demo', 'xhs']);
    expect(rankByHours({ ...DEFAULT_PLAN, xhs: 12 })).toEqual(['xhs', 'content', 'demo']);
    expect(rankByHours({ content: 1, xhs: 4, demo: 4, reserve: 0, agent: 0 })).toEqual(['xhs', 'demo', 'content']);
  });
});

describe('reconcilePlan', () => {
  const local = { ...DEFAULT_PLAN, demo: 9 };
  it('prefers a saved server plan', () => {
    const r = reconcilePlan({ plan: { content: 3, xhs: 3, demo: 3, reserve: 1, agent: 1 }, saved: true }, local);
    expect(r).toEqual({ plan: { content: 3, xhs: 3, demo: 3, reserve: 1, agent: 1 }, pushLocal: false });
  });
  it('uploads a customised local plan when the server has none', () => {
    expect(reconcilePlan({ plan: DEFAULT_PLAN, saved: false }, local)).toEqual({ plan: local, pushLocal: true });
  });
  it('does nothing when neither side was ever customised', () => {
    expect(reconcilePlan({ plan: DEFAULT_PLAN, saved: false }, { ...DEFAULT_PLAN })).toEqual({ plan: DEFAULT_PLAN, pushLocal: false });
  });
});
