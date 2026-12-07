import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.WORKBENCH_DATA_DIR = mkdtempSync(join(tmpdir(), 'wb-tasksboard-'));
process.env.VITEST = '1';

const { TasksService, buildColumns, buildFocus, scoreTask } = await import('../src/services/tasksBoard');
import type { TaskLite } from '../src/services/productPortfolio';
import type { NotionConfig } from '../src/services/notionPipeline';

const DAY = 86_400_000;
const now = Date.parse('2026-10-27T12:00:00Z');
const TZ = 'Europe/Oslo';
const today = '2026-10-27';

const task = (over: Partial<TaskLite> & { editedDaysAgo?: number }): TaskLite => ({
  id: over.id ?? Math.random().toString(36).slice(2), url: 'https://notion.so/x', name: over.name ?? 't', status: over.status ?? 'TO DO', type: null,
  priority: over.priority ?? null, catalog: over.catalog ?? null, subCatalog: null, tags: over.tags ?? [], sprints: over.sprints ?? [],
  hasDue: Boolean(over.due), due: over.due ?? null, hasEpic: false, createdAt: new Date(now - 90 * DAY).toISOString(),
  editedAt: new Date(now - (over.editedDaysAgo ?? 1) * DAY).toISOString(),
});

describe('scoring', () => {
  it('scores notion tasks by due date, priority and status', () => {
    expect(scoreTask(task({ due: '2026-10-25' }), now, today)).toMatchObject({ score: 100, strong: true });
    expect(scoreTask(task({ due: '2026-10-27' }), now, today)).toMatchObject({ score: 92, strong: true });
    expect(scoreTask(task({ priority: 'High' }), now, today)).toMatchObject({ score: 75, strong: true });
    expect(scoreTask(task({ status: 'Doing', editedDaysAgo: 1 }), now, today)).toMatchObject({ score: 66, strong: false });
    expect(scoreTask(task({ status: 'Doing', editedDaysAgo: 30 }), now, today)!.score).toBe(50);
    expect(scoreTask(task({ status: 'Review' }), now, today)).toMatchObject({ score: 55, reason: '等你验收' });
    expect(scoreTask(task({ status: 'TO DO' }), now, today)).toBeNull();
    expect(scoreTask(task({ status: 'Done' }), now, today)).toBeNull();
  });
});

describe('buildFocus', () => {
  it('ranks strongest notion tasks first, at most 5, and caps weak "just Doing" items', () => {
    const tasks = [
      ...Array.from({ length: 8 }, (_, i) => task({ name: `doing-${i}`, status: 'Doing', editedDaysAgo: i })),
      task({ name: 'review-me', status: 'Review' }),
      task({ name: 'urgent', status: 'TO DO', due: '2026-10-27' }),
      task({ name: 'draft', status: 'TO DO', catalog: '文章输出', priority: 'High' }),
      task({ name: 'archived', status: 'Archived', priority: 'High' }),
    ];
    const focus = buildFocus(tasks, now, TZ);
    expect(focus[0].title).toBe('urgent');
    expect(focus).toHaveLength(4);
    expect(focus.filter((f) => /正在做|等你验收/.test(f.reason)).length).toBeLessThanOrEqual(3);
    expect(focus.some((f) => f.title === 'draft' || f.title === 'archived' || f.title === 'review-me')).toBe(false);
    expect(focus[0]).toMatchObject({ source: 'notion', url: 'https://notion.so/x' });
  });

  it('returns empty when no task qualifies', () => {
    expect(buildFocus([], now, TZ)).toEqual([]);
    expect(buildFocus([task({ status: 'Done' }), task({ status: 'TO DO' })], now, TZ)).toEqual([]);
  });
});

describe('buildColumns', () => {
  it('splits real tasks into Doing / Review / To do and puts high priority and due dates first', () => {
    const cols = buildColumns([
      task({ name: 'a', status: 'Doing', editedDaysAgo: 5 }),
      task({ name: 'b', status: 'Doing', priority: 'High', editedDaysAgo: 9 }),
      task({ name: 'c', status: 'Doing', due: '2026-11-01', editedDaysAgo: 2 }),
      task({ name: 'r', status: 'Review' }),
      task({ name: 'g', status: 'Grooming' }),
      task({ name: 't', status: 'TO DO' }),
      task({ name: 'auto', status: 'TO DO', catalog: '文章输出' }),
      task({ name: 'done', status: 'Done' }),
    ], now);
    expect(cols.doing.map((c) => c.name)).toEqual(['b', 'c', 'a']);
    expect(cols.review.map((c) => c.name)).toEqual(['r']);
    expect(cols.todo.map((c) => c.name).sort()).toEqual(['g', 't']);
  });
});

describe('TasksService', () => {
  const cfg = (token: string | null): NotionConfig => ({ token, dataSourceId: 'x', version: '2025-09-03', maxPages: 100 });
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ results: [{ id: 't1', url: 'u', created_time: '2026-10-01T00:00:00Z', last_edited_time: new Date(now - DAY).toISOString(), properties: { Name: { type: 'title', title: [{ plain_text: '解决百度收录' }] }, Status: { type: 'status', status: { name: 'Doing' } }, Catalog: { type: 'select', select: { name: '公众号业务' } } } }], has_more: false }));
  }) as unknown as typeof fetch;

  it('serves the notion board and caches the query', async () => {
    calls = 0;
    const svc = new TasksService(cfg('tok'), { taskDataSourceId: 'x', staleDoingDays: 14 }, fetchImpl, 60_000);
    const o = await svc.getOverview(false, now);
    expect(o.notion).toMatchObject({ ok: true, counts: { doing: 1, review: 0, todo: 0 } });
    expect(o.focus.map((f) => f.title)).toEqual(['解决百度收录']);
    await svc.getOverview(false, now + 1000);
    expect(calls).toBe(1);
    await svc.getOverview(true, now + 2000);
    expect(calls).toBe(2);
  });

  it('degrades when no notion token is configured', async () => {
    const o = await new TasksService(cfg(null), { taskDataSourceId: 'x', staleDoingDays: 14 }, fetchImpl).getOverview(false, now);
    expect(o.notion).toMatchObject({ configured: false, ok: false });
    expect(o.focus).toEqual([]);
  });
});
