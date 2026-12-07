import { describe, it, expect } from 'vitest';
import type { TaskCard } from '../../types';
import { countByProduct, dueLabel, filterCards, staleBadge } from './tasksPresentation';

const card = (over: Partial<TaskCard>): TaskCard => ({ id: 'x', name: 'n', status: 'Doing', priority: null, product: 'content', due: null, sprints: [], staleDays: 1, url: 'u', ...over });

describe('tasksPresentation', () => {
  it('filters and counts by product', () => {
    const cards = [card({ product: 'content' }), card({ product: 'demo' }), card({ product: 'content' })];
    expect(filterCards(cards, 'all')).toHaveLength(3);
    expect(filterCards(cards, 'content')).toHaveLength(2);
    expect(countByProduct(cards)).toEqual({ content: 2, demo: 1 });
  });

  it('labels due dates relative to today without timezone drift', () => {
    expect(dueLabel(null, '2026-10-27')).toBeNull();
    expect(dueLabel('2026-10-27', '2026-10-27')).toEqual({ text: '今天截止', overdue: false });
    expect(dueLabel('2026-10-27T22:30:00.000+01:00', '2026-10-27')).toEqual({ text: '今天截止', overdue: false });
    expect(dueLabel('2026-10-28', '2026-10-27')).toEqual({ text: '明天截止', overdue: false });
    expect(dueLabel('2026-11-05', '2026-10-27')).toEqual({ text: '11/5 截止', overdue: false });
    expect(dueLabel('2026-10-24', '2026-10-27')).toEqual({ text: '逾期 3 天', overdue: true });
  });

  it('flags long-untouched Doing tasks only', () => {
    expect(staleBadge({ status: 'Doing', staleDays: 20 })).toBe('20 天未动');
    expect(staleBadge({ status: 'Doing', staleDays: 3 })).toBeNull();
    expect(staleBadge({ status: 'Review', staleDays: 40 })).toBeNull();
  });
});
