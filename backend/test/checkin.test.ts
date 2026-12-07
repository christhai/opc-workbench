import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CheckinError, CheckinService, DEFAULT_ITEMS } from '../src/services/checkin';
import { WorkLogService, WorkLogStore, localDateKey } from '../src/services/workLog';

const DAY = 86_400_000;
const now = new Date(2026, 9, 28, 12).getTime();
const today = localDateKey(now);
const code = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return (e as CheckinError).code; } };

describe('CheckinService', () => {
  let dir: string;
  let store: WorkLogStore;
  let work: WorkLogService;
  let svc: CheckinService;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'checkin-'));
    store = new WorkLogStore(join(dir, 'w.sqlite'));
    work = new WorkLogService(store);
    svc = new CheckinService(work);
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const hours = () => work.overview(60, now).entries.reduce((a, e) => a + e.hours, 0);

  it('lists the four default items, none ticked', () => {
    const o = svc.overview(undefined, now);
    expect(o.items.map((i) => i.id)).toEqual(DEFAULT_ITEMS.map((i) => i.id));
    expect(o).toMatchObject({ date: today, today, done: 0, total: 4, recordedMinutes: 0, fullStreak: 0 });
    expect(o.items.find((i) => i.id === 'wechat-publish')).toMatchObject({ minutes: 30, checked: false });
    expect(o.items.find((i) => i.id === 'xhs-note')).toMatchObject({ minutes: 30, checked: false });
  });

  it('ticking records 30 minutes in the work log; ticking twice does not duplicate; un-ticking removes it', () => {
    let o = svc.setChecked({ date: today, itemId: 'wechat-publish', checked: true }, now);
    expect(o).toMatchObject({ done: 1, recordedMinutes: 30 });
    const entries = work.overview(60, now).entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ date: today, line: 'content', type: '内容运营', hours: 0.5 });
    expect(entries[0].note).toContain('打卡：发布一篇公众号文章');
    svc.setChecked({ date: today, itemId: 'wechat-publish', checked: true }, now);
    expect(work.overview(60, now).entries).toHaveLength(1);
    o = svc.setChecked({ date: today, itemId: 'wechat-publish', checked: false }, now);
    expect(o).toMatchObject({ done: 0, recordedMinutes: 0 });
    expect(work.overview(60, now).entries).toHaveLength(0);
    expect(() => svc.setChecked({ date: today, itemId: 'wechat-publish', checked: false }, now)).not.toThrow();
  });

  it('only removes the entry it created, never other work-log entries', () => {
    const mine = work.add({ date: today, line: 'demo', type: '产品研发', hours: 4, note: '手动记录' }, now);
    svc.setChecked({ date: today, itemId: 'xhs-note', checked: true }, now);
    svc.setChecked({ date: today, itemId: 'xhs-note', checked: false }, now);
    const left = work.overview(60, now).entries;
    expect(left.map((e) => e.id)).toEqual([mine.id]);
  });

  it('an automated item (0 minutes) ticks without recording any time', () => {
    // 默认项没有自动化项，用自定义列表覆盖这个分支
    const auto = new CheckinService(work, [{ id: 'auto-item', label: '自动完成的任务', hint: '', line: 'content', type: '内容运营', defaultMinutes: 0, automated: true }]);
    const o = auto.setChecked({ date: today, itemId: 'auto-item', checked: true }, now);
    expect(o).toMatchObject({ done: 1, recordedMinutes: 0 });
    expect(work.overview(60, now).entries).toHaveLength(0);
    auto.setChecked({ date: today, itemId: 'auto-item', checked: false }, now);
    expect(auto.overview(today, now).done).toBe(0);
  });

  it('changing the minutes updates the default and an already-ticked entry', () => {
    svc.setChecked({ date: today, itemId: 'xhs-note', checked: true }, now);
    let o = svc.setMinutes({ itemId: 'xhs-note', minutes: 60, date: today }, now);
    expect(o.items.find((i) => i.id === 'xhs-note')).toMatchObject({ minutes: 60, recordedMinutes: 60 });
    expect(hours()).toBe(1);
    o = svc.setMinutes({ itemId: 'xhs-note', minutes: 0, date: today }, now);
    expect(hours()).toBe(0);
    expect(o.items.find((i) => i.id === 'xhs-note')).toMatchObject({ checked: true, recordedMinutes: 0 });
    svc.setMinutes({ itemId: 'xhs-note', minutes: 45, date: today }, now);
    expect(hours()).toBe(0.75);
    const tomorrowOverview = svc.setChecked({ date: localDateKey(now - DAY), itemId: 'xhs-note', checked: true }, now);
    expect(tomorrowOverview.items.find((i) => i.id === 'xhs-note')!.recordedMinutes).toBe(45);
  });

  it('can backfill yesterday and tracks the full-completion streak', () => {
    for (const day of [now - DAY, now]) {
      for (const it of DEFAULT_ITEMS) svc.setChecked({ date: localDateKey(day), itemId: it.id, checked: true }, now);
    }
    const o = svc.overview(undefined, now);
    expect(o).toMatchObject({ done: 4, total: 4, fullStreak: 2 });
    expect(o.recordedMinutes).toBe(90);
    expect(o.history).toHaveLength(14);
    expect(o.history[13]).toMatchObject({ date: today, done: 4 });
    expect(work.overview(60, now).entries.filter((e) => e.date === localDateKey(now - DAY))).toHaveLength(4);
    svc.setChecked({ date: today, itemId: 'wechat-publish', checked: false }, now);
    expect(svc.overview(undefined, now).fullStreak).toBe(1);
  });

  it('validates input', () => {
    expect(code(() => svc.setChecked({ date: today, itemId: 'nope', checked: true }, now))).toBe('UNKNOWN_ITEM');
    expect(code(() => svc.setChecked({ date: '28/10/2026', itemId: 'wechat-publish', checked: true }, now))).toBe('BAD_DATE');
    expect(code(() => svc.setChecked({ date: localDateKey(now + 2 * DAY), itemId: 'wechat-publish', checked: true }, now))).toBe('FUTURE_DATE');
    expect(code(() => svc.setChecked({ date: localDateKey(now - 90 * DAY), itemId: 'wechat-publish', checked: true }, now))).toBe('OLD_DATE');
    expect(code(() => svc.setMinutes({ itemId: 'wechat-publish', minutes: 37 }, now))).toBe('BAD_MINUTES');
    expect(code(() => svc.setMinutes({ itemId: 'nope', minutes: 30 }, now))).toBe('UNKNOWN_ITEM');
    expect(code(() => svc.overview('2026-13-99', now))).toBe('BAD_DATE');
  });
});
