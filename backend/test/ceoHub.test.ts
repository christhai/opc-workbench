import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CeoHubError, CeoHubService, buildTotals, defaultCeoHubConfig, sortDecisions, summarizeDecision, summarizeExperiment, summarizeNote, summarizeOkr, type CeoHubIds } from '../src/services/ceoHub';

const ids: CeoHubIds = { hubPageId: '40d975d6-a026-80ed-a2ad-c08d5d471f32', decisionDs: 'dec', okrDs: 'okr', notesDs: 'notes', experimentsDs: 'exp' };
const now = new Date(2026, 10, 4, 12, 0);

const t = (s: string) => ({ type: 'title', title: [{ plain_text: s }] });
const sel = (s: string | null) => ({ type: 'select', select: s ? { name: s } : null });
const date = (start: string | null, end: string | null = null) => ({ type: 'date', date: start ? { start, end } : null });
const num = (n: number | null) => ({ type: 'number', number: n });
const txt = (s: string) => ({ type: 'rich_text', rich_text: [{ plain_text: s }] });

const decision = (title: string, status: string, review: string | null, edited = '2026-11-03T10:00:00.000Z') => ({ id: `d-${title}`, url: `u-${title}`, last_edited_time: edited, properties: { 决策: t(title), 状态: sel(status), 类型: sel('赛道取舍'), 复盘日期: date(review), 决策日期: date(null), 置信度: sel('中'), 结果: sel(null) } });

describe('summaries', () => {
  it('flags decisions whose review date has come, is close, or is far (only for decided / validating ones)', () => {
    expect(summarizeDecision(decision('A', '验证中', '2026-11-03'), now)).toMatchObject({ review: 'overdue', daysToReview: -1 });
    expect(summarizeDecision(decision('B', '已决定', '2026-11-04'), now)).toMatchObject({ review: 'overdue', daysToReview: 0 });
    expect(summarizeDecision(decision('C', '已决定', '2026-11-10'), now)).toMatchObject({ review: 'soon', daysToReview: 6 });
    expect(summarizeDecision(decision('D', '已决定', '2026-12-30'), now).review).toBe('ok');
    expect(summarizeDecision(decision('E', '讨论中', '2026-11-01'), now).review).toBeNull();
    expect(summarizeDecision(decision('F', '已复盘', '2026-11-01'), now).review).toBeNull();
    expect(summarizeDecision(decision('G', '已决定', null), now)).toMatchObject({ review: null, daysToReview: null });
  });

  it('computes how long a decision has been idle', () => {
    expect(summarizeDecision(decision('A', '讨论中', null, '2026-10-20T10:00:00.000Z'), now).idleDays).toBe(15);
  });

  it('sorts overdue first, then soon, then by status, then by date', () => {
    const items = ['讨论中', '已决定', '验证中', '已决定'].map((s, i) => summarizeDecision(decision(`x${i}`, s, i === 3 ? '2026-11-02' : i === 1 ? '2026-11-09' : null), now));
    expect(sortDecisions(items).map((d) => d.title)).toEqual(['x3', 'x1', 'x2', 'x0']);
  });

  it('summarises notes, OKRs (with progress) and experiments (with overdue)', () => {
    const note = { id: 'n', url: 'u', properties: { 要点: t('先补测量'), 类型: sel('决定'), 来源: sel('Devin 对话'), 日期: date('2026-11-03'), 状态: sel('新'), 标签: { type: 'multi_select', multi_select: [{ name: '经营' }] } } };
    expect(summarizeNote(note)).toEqual({ id: 'n', url: 'u', text: '先补测量', type: '决定', source: 'Devin 对话', date: '2026-11-03', status: '新', tags: ['经营'] });
    const kr = { id: 'k', properties: { 名称: t('月收入'), 层级: sel('关键结果 KR'), 周期: sel('26Q4'), 起始值: num(100), 目标值: num(500), 当前值: num(300), '完成度 %': { type: 'formula', formula: { number: 50 } }, 所属目标: { type: 'relation', relation: [{ id: 'o1' }] }, 指标: txt('月收入（元）'), 状态: sel('进行中') } };
    expect(summarizeOkr(kr)).toMatchObject({ progress: 50, parent: 'o1', metric: '月收入（元）', isExample: false });
    expect(summarizeOkr({ id: 'k2', properties: { ...kr.properties, 名称: t('【示例，可删】KR'), '完成度 %': { type: 'formula', formula: { number: null } } } })).toMatchObject({ progress: 50, isExample: true });
    expect(summarizeOkr({ id: 'k3', properties: { 名称: t('空'), 起始值: num(null), 目标值: num(null), 当前值: num(null), '完成度 %': { type: 'formula', formula: { number: 0 } } } }).progress).toBeNull();
    const exp = (status: string, end: string | null) => summarizeExperiment({ id: 'e', properties: { 实验: t('头条 4 周'), 渠道: sel('今日头条'), 状态: sel(status), 周期: date('2026-10-01', end), 核心指标: txt('阅读'), 基线: num(5), 结果: num(null), 结论: sel('未结束') } }, now);
    expect(exp('进行中', '2026-11-03').overdue).toBe(true);
    expect(exp('进行中', '2026-11-30').overdue).toBe(false);
    expect(exp('已结束', '2026-10-30').overdue).toBe(false);
  });

  it('totals ignore example objectives and count what needs attention', () => {
    const decisions = { ok: true, error: null, items: [summarizeDecision(decision('A', '已决定', '2026-11-01'), now), summarizeDecision(decision('B', '讨论中', null, '2026-10-01T00:00:00.000Z'), now), summarizeDecision(decision('C', '已复盘', null), now)] };
    const okrs = { ok: true, error: null, items: [{ level: '目标 O', isExample: true, status: '未开始' }, { level: '目标 O', isExample: false, status: '进行中' }, { level: '目标 O', isExample: false, status: '放弃' }, { level: '关键结果 KR', isExample: false, status: '进行中' }] as never };
    const experiments = { ok: true, error: null, items: [{ status: '进行中' }, { status: '想法' }] as never };
    const notes = { ok: true, error: null, items: [{ status: '新' }, { status: '已处理' }, { status: '新' }] as never };
    expect(buildTotals({ decisions, okrs, experiments, notes })).toEqual({ decisionsOpen: 2, reviewDue: 1, staleDiscussions: 1, okrObjectives: 1, experimentsRunning: 1, newNotes: 2 });
  });
});

describe('service', () => {
  const page = (id: string, props: Record<string, unknown>, parentDs?: string) => ({ id, url: `https://n/${id}`, last_edited_time: '2026-11-03T10:00:00.000Z', parent: { data_source_id: parentDs }, properties: props });
  const fakeFetch = (handlers: Record<string, (body: any, method: string) => unknown>, calls: Array<{ method: string; path: string; body: any }> = []) =>
    (async (url: string, init: { method: string; body?: string }) => {
      const path = String(url).replace('https://api.notion.com/v1/', '');
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method: init.method, path, body });
      const key = Object.keys(handlers).find((k) => path.startsWith(k));
      if (!key) return { ok: false, status: 404, json: async () => ({}) };
      const res = handlers[key](body, init.method);
      return res instanceof Error ? { ok: false, status: 500, json: async () => ({}) } : { ok: true, status: 200, json: async () => res };
    }) as unknown as typeof fetch;
  const results = (...pages: unknown[]) => ({ results: pages, has_more: false });

  it('reads all four sources in parallel and shows one failing source without hiding the others', async () => {
    const calls: Array<{ method: string; path: string; body: any }> = [];
    const f = fakeFetch({
      'data_sources/dec': () => results(decision('A', '已决定', '2026-11-01')),
      'data_sources/okr': () => new Error('boom'),
      'data_sources/exp': () => results(),
      'data_sources/notes': () => results({ id: 'n', properties: { 要点: t('要点甲'), 类型: sel('洞察'), 状态: sel('新'), 日期: date('2026-11-03'), 来源: sel('手动') } }),
    }, calls);
    const svc = new CeoHubService({ token: 'tok', version: 'v', ids }, f);
    const o = await svc.getOverview({ now });
    expect(o.configured).toBe(true);
    expect(o.decisions.items.map((d) => d.title)).toEqual(['A']);
    expect(o.okrs).toEqual({ ok: false, error: 'Notion 返回 500', items: [] });
    expect(o.notes.items[0].text).toBe('要点甲');
    expect(o.totals).toMatchObject({ reviewDue: 1, newNotes: 1 });
    expect(o.hubUrl).toBe('https://www.notion.so/40d975d6a02680eda2adc08d5d471f32');
    expect(calls.every((c) => c.method === 'POST')).toBe(true);
    const again = await svc.getOverview({ now });
    expect(again).toBe(o);
    expect(calls).toHaveLength(4);
    await svc.getOverview({ now, refresh: true });
    expect(calls).toHaveLength(8);
  });

  it('tells you what is missing when it is not configured', async () => {
    const a = await new CeoHubService({ token: null, version: 'v', ids }, fakeFetch({})).getOverview({ now });
    expect(a.configured).toBe(false);
    expect(a.decisions.error).toContain('NOTION_API_KEY');
    const b = await new CeoHubService({ token: 'tok', version: 'v', ids: null }, fakeFetch({})).getOverview({ now });
    expect(b.decisions.error).toContain('ceo-hub.json');
  });

  it('adds a key point from the workbench with validation, source "工作台" and status "新"', async () => {
    const calls: Array<{ method: string; path: string; body: any }> = [];
    const f = fakeFetch({ pages: () => ({ id: 'new', url: 'u', properties: { 要点: t('先补测量'), 类型: sel('决定'), 来源: sel('工作台'), 状态: sel('新'), 日期: date('2026-11-04') } }), 'blocks/': () => ({ results: [] }) }, calls);
    const svc = new CeoHubService({ token: 'tok', version: 'v', ids }, f);
    const n = await svc.addNote({ text: ' 先补测量 ', type: '决定', tags: ['经营'], detail: '原因：没有数据' }, now);
    expect(n).toMatchObject({ id: 'new', text: '先补测量', source: '工作台', status: '新' });
    const create = calls[0].body;
    expect(create.parent.data_source_id).toBe('notes');
    expect(create.properties['日期'].date.start).toBe('2026-11-04');
    expect(create.properties['标签'].multi_select).toEqual([{ name: '经营' }]);
    expect(calls[1].path).toBe('blocks/new/children');
    for (const bad of [{ text: '  ' }, { text: 'x'.repeat(501) }, { text: 'x', type: '乱写' }, { text: 'x', tags: ['不存在'] }, { text: 'x', date: '11/04' }]) {
      await expect(svc.addNote(bad, now)).rejects.toBeInstanceOf(CeoHubError);
    }
    await expect(new CeoHubService({ token: null, version: 'v', ids }, f).addNote({ text: 'x' })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });

  it('only lets you change the status of pages that live in the notes database', async () => {
    const calls: Array<{ method: string; path: string; body: any }> = [];
    const f = fakeFetch({
      'pages/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa': (body, method) => (method === 'GET' ? page('a', {}, 'notes') : page('a', { 要点: t('x'), 状态: sel('已处理') })),
      'pages/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb': () => page('b', {}, 'some-other-database'),
    }, calls);
    const svc = new CeoHubService({ token: 'tok', version: 'v', ids }, f);
    expect((await svc.setNoteStatus('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '已处理')).status).toBe('已处理');
    await expect(svc.setNoteStatus('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '归档')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
    await expect(svc.setNoteStatus('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '乱写')).rejects.toMatchObject({ code: 'BAD_STATUS' });
    await expect(svc.setNoteStatus('not-an-id', '归档')).rejects.toMatchObject({ code: 'BAD_ID' });
  });

  it('reads the database ids from data/ceo-hub.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ceo-'));
    try {
      writeFileSync(join(dir, 'ceo-hub.json'), JSON.stringify(ids));
      expect(defaultCeoHubConfig(join(dir, 'ceo-hub.json'), { NOTION_API_KEY: ' k ' }).ids).toEqual(ids);
      expect(defaultCeoHubConfig(join(dir, 'ceo-hub.json'), { NOTION_API_KEY: ' k ' }).token).toBe('k');
      expect(defaultCeoHubConfig(join(dir, 'missing.json'), {}).ids).toBeNull();
      writeFileSync(join(dir, 'bad.json'), '{"hubPageId": "x"}');
      expect(defaultCeoHubConfig(join(dir, 'bad.json'), {}).ids).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
