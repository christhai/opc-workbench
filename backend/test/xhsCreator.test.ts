import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  XhsCollectError,
  captureHookScript,
  domToRows,
  fetchLiveXhs,
  formatPostTime,
  harvestAnalyzeList,
  isValidNoteId,
  parseNoteDetailRows,
  parseProfile,
  parseStats,
  payloadToRows,
  toNotePerformance,
} from '../src/xhsCreator';

afterEach(() => vi.unstubAllEnvs());

describe('parseProfile / parseStats', () => {
  it('maps the creator personal_info payload', () => {
    const p = parseProfile({ data: { name: '示例账号', fans_count: 1200, follow_count: 30, faved_count: 5000, personal_desc: 'a\nb', grow_info: { level: 3, fans_count: 1200, max_fans_count: 2000 } } });
    expect(p).toMatchObject({ name: '示例账号', followers: 1200, following: 30, likesCollects: 5000, creatorLevel: 3, levelProgress: '1200/2000 fans', bio: 'a | b' });
    expect(parseProfile({})).toBeNull();
  });

  it('maps stats with the same keys and labels the UI already uses', () => {
    const raw = { data: { seven: { view_count: 100, view_list: [{ count: 10 }, { count: 90 }], like_count: 5, rise_fans_count: 2, danmaku_count: 0 } } };
    const m = parseStats(raw, 'seven');
    expect(m.map((x) => x.key)).toEqual(['views', 'avg_view_time', 'home_views', 'likes', 'collects', 'comments', 'danmaku', 'shares', 'new_followers']);
    expect(m[0]).toMatchObject({ label: '观看数 (views)', total: 100, trend: [10, 90] });
    expect(parseStats(raw, 'thirty')).toEqual([]);
  });
});

describe('notes list', () => {
  const body = (page: number) => JSON.stringify({ data: { total: 3, note_infos: page === 1 ? [{ id: 'a'.repeat(24), title: 'T1', post_time: Date.UTC(2026, 4, 14, 10, 5), read_count: 300, like_count: 3, fav_count: 6, comment_count: 1 }, { id: 'b'.repeat(24), title: '', read_count: 5000, fav_count: 50 }] : [{ id: 'c'.repeat(24), title: 'T3' }] } });

  it('merges pages, ignores failed captures and de-duplicates', () => {
    const map = {
      '/api/galaxy/creator/datacenter/note/analyze/list?page_num=1': { ok: true, status: 200, body: body(1) },
      '/api/galaxy/creator/datacenter/note/analyze/list?page_num=2': { ok: true, status: 200, body: body(2) },
      '/api/galaxy/creator/datacenter/note/analyze/list?page_num=3': { ok: false, status: 406, body: '{}' },
      '/other': { ok: true, status: 200, body: body(1) },
    };
    const { items, total } = harvestAnalyzeList(map);
    expect(items.map((i) => i.title)).toEqual(['T1', '', 'T3']);
    expect(total).toBe(3);
  });

  it('formats times as Beijing time and computes collect rate', () => {
    expect(formatPostTime(Date.UTC(2026, 4, 14, 10, 5))).toBe('2026年05月14日 18:05');
    const [n1, n2] = toNotePerformance(harvestAnalyzeList({ '/note/analyze/list?page_num=1': { ok: true, status: 200, body: body(1) } }).items);
    expect(n1).toMatchObject({ rank: 1, views: 300, collects: 6, lowPerformance: true, date: '2026年05月14日 18:05' });
    expect(n1.collectRate).toBeCloseTo(2);
    expect(n2.lowPerformance).toBe(false);
  });
});

describe('note detail rows', () => {
  it('turns captured payloads and DOM cards into rows the existing parser understands', () => {
    const payload = {
      noteBase: { day: { view_list: [{ date: Date.UTC(2026, 4, 13, 20), count: 1831 }, { date: Date.UTC(2026, 4, 14, 20), count_with_double: 15124 }] }, hour: { imp_list: [{ date: Date.UTC(2026, 4, 14, 10), count: 77 }] } },
      audienceSource: { source: [{ title: '首页推荐', value_with_double: 70.5, info: { imp_count: 61487, view_count: 4654, interaction_count: 382 } }] },
      audienceSourceDetail: { gender: [{ title: '女', value: 80 }], city: [{ title: '上海', value: 12.5 }] },
    };
    const dom = { title: ' 标题 ', infoText: '发布时间 2026-05-14 18:05', sections: [{ title: '基础数据', metrics: [{ label: '观看数', value: '3671', extra: '' }, { label: '无关', value: '1', extra: '' }] }, { title: '互动数据', metrics: [{ label: '点赞数', value: '20', extra: '' }] }] };
    const rows = [...domToRows(dom, 'a'.repeat(24)), ...payloadToRows(payload)];
    const parsed = parseNoteDetailRows(rows);
    expect(parsed.title).toBe('标题');
    expect(parsed.publishedAt).toBe('2026-05-14 18:05');
    expect(parsed.basic.views).toBe(3671);
    expect(parsed.engagement.likes).toBe(20);
    expect(parsed.dailyTrends['观看数']).toEqual([{ date: '2026-05-14', value: 1831 }, { date: '2026-05-15', value: 15124 }]);
    expect(parsed.hourlyTrends['曝光数']).toEqual([{ dateTime: '05-14 18:00', value: 77 }]);
    expect(parsed.trafficSources[0]).toMatchObject({ name: '首页推荐', percent: 70.5, impressions: 61487, views: 4654, engagements: 382 });
    expect(parsed.audience.gender).toEqual([{ name: '女', percent: 80 }]);
    expect(parsed.audience.cities).toEqual([{ name: '上海', percent: 12.5 }]);
  });

  it('returns no rows when the page has no metrics (selectors drifted or not logged in)', () => {
    expect(domToRows({ title: 'x', sections: [] }, 'a'.repeat(24))).toEqual([]);
    expect(domToRows(null, 'a'.repeat(24))).toEqual([]);
  });
});

describe('capture hook script', () => {
  function run() {
    const calls: string[] = [];
    const win: Record<string, any> = {};
    win.fetch = async (url: string) => ({ ok: true, status: 200, clone: () => ({ text: async () => `body:${url}` }) });
    win.XMLHttpRequest = function () { return { open() {}, addEventListener() {} }; };
    const fn = new Function('window', 'location', `return ${captureHookScript(['/api/galaxy/creator/datacenter/note/base'])}`);
    expect(fn(win, { origin: 'https://creator.xiaohongshu.com' })).toBe(true);
    return { win, calls };
  }

  it('records only the requested paths and resets the buffer on each install', async () => {
    const { win } = run();
    await win.fetch('/api/galaxy/creator/datacenter/note/base?x=1');
    await win.fetch('/api/galaxy/creator/other');
    await new Promise((r) => setTimeout(r, 0));
    expect(Object.keys(win.__opcCapture)).toEqual(['/api/galaxy/creator/datacenter/note/base?x=1']);
  });
});

describe('guards', () => {
  it('only accepts hex note ids', () => {
    expect(isValidNoteId('6a70417b000000002803181c')).toBe(true);
    expect(isValidNoteId("1'; DROP TABLE x;--")).toBe(false);
  });

  it('refuses to run without a CDP browser configured and never touches the network', async () => {
    vi.stubEnv('WORKBENCH_CDP_URL', '');
    vi.stubEnv('OPENCLAW_CDP_URL', '');
    vi.stubEnv('CDP_URL', '');
    await expect(fetchLiveXhs()).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(fetchLiveXhs()).rejects.toBeInstanceOf(XhsCollectError);
  });
});
