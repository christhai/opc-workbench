import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BusinessMetricsService, MetricsError, MetricsStore, type ZsxqCollector } from '../src/services/businessMetrics';
import { CollectGate, LOGIN_PAUSE_MS, RATE_LIMIT_PAUSE_MS, pauseFor, politePause } from '../src/services/collectGate';
import { ContentPerformanceService, ContentPerformanceStore, type WechatArticle } from '../src/services/contentPerformance';
import { IncomeReportService, IncomeStore, type IncomeRow } from '../src/services/incomeReport';
import { WorkLogStore } from '../src/services/workLog';

const now = new Date(2026, 9, 29, 12).getTime();
const H = 3_600_000;

describe('CollectGate', () => {
  let dir: string;
  let store: WorkLogStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gate-'));
    store = new WorkLogStore(join(dir, 'w.sqlite'));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('classifies errors: rate limit → 24h, login problems → 6h, anything else → no pause', () => {
    expect(pauseFor(new MetricsError('ZSXQ_RATE_LIMITED', 'x'))).toEqual({ ms: RATE_LIMIT_PAUSE_MS, kind: 'rate' });
    expect(pauseFor(new MetricsError('WECHAT_RATE_LIMITED', 'x'))?.ms).toBe(24 * H);
    expect(pauseFor(new MetricsError('XHS_RATE_LIMITED', 'x'))).toEqual({ ms: RATE_LIMIT_PAUSE_MS, kind: 'rate' });
    for (const code of ['ZSXQ_NOT_LOGGED_IN', 'ZSXQ_INCOME_DENIED', 'WECHAT_NOT_LOGGED_IN', 'XHS_NOT_LOGGED_IN']) expect(pauseFor(new MetricsError(code, 'x'))).toEqual({ ms: LOGIN_PAUSE_MS, kind: 'login' });
    expect(pauseFor(new MetricsError('CDP_UNAVAILABLE', 'x'))).toBeNull();
    expect(pauseFor(new Error('boom'))).toBeNull();
  });

  it('pauses a site, tells you until when, expires, and survives a restart', () => {
    const gate = new CollectGate(store);
    expect(gate.paused('zsxq', now)).toBeNull();
    expect(() => gate.assertOpen('zsxq', now)).not.toThrow();
    gate.noteFailure('zsxq', new MetricsError('ZSXQ_RATE_LIMITED', '星球访问太频繁'), now);
    expect(gate.paused('zsxq', now + 23 * H)).toMatchObject({ reason: '星球访问太频繁' });
    expect(gate.paused('zsxq', now + 25 * H)).toBeNull();
    expect(gate.paused('wechat', now)).toBeNull();
    let msg = '';
    try { gate.assertOpen('zsxq', now + H); } catch (e) { msg = (e as MetricsError).message; expect((e as MetricsError).code).toBe('COLLECT_PAUSED'); }
    expect(msg).toContain('私域社群已暂停自动读取到');
    expect(msg).toContain('手动点“重新读取”');
    expect(new CollectGate(store).paused('zsxq', now + H)).not.toBeNull();
    gate.noteSuccess('zsxq');
    expect(gate.paused('zsxq', now + H)).toBeNull();
    gate.noteFailure('wechat', new MetricsError('CDP_UNAVAILABLE', 'x'), now);
    expect(gate.paused('wechat', now)).toBeNull();
  });

  it('does not wait in tests', async () => {
    const t = Date.now();
    await politePause();
    expect(Date.now() - t).toBeLessThan(100);
  });

  describe('metrics service', () => {
    const snap = { members: 78, topics: 1, digests: 0, files: 0, expired: 63, priceYuan: null };
    const build = (collector: ZsxqCollector) => {
      const ms = new MetricsStore(join(dir, 'm.sqlite'));
      const svc = new BusinessMetricsService(
        ms, { cdpUrl: 'x', groupId: '123456' }, fetch, collector,
        { cdpUrl: 'x' }, async () => ({ followers: 1, readers: null, shares: null, newFollowers: null, articles: null, statDate: null }),
        { cdpUrl: 'x' }, async () => { throw new MetricsError('XHS_NOT_LOGGED_IN', '小红书未登录'); },
      );
      svc.gate = new CollectGate(store);
      return { svc, ms };
    };

    it('a rate-limit answer pauses automatic reads (no more requests), while a manual read still goes through and lifts the pause', async () => {
      let calls = 0;
      let limited = true;
      const { svc, ms } = build(async () => {
        calls += 1;
        if (limited) throw new MetricsError('ZSXQ_RATE_LIMITED', '访问太频繁');
        return snap;
      });
      await expect(svc.collectZsxq(now, { auto: true })).rejects.toThrow('访问太频繁');
      expect(calls).toBe(1);
      await expect(svc.collectZsxq(now + H, { auto: true })).rejects.toThrow(/已暂停自动读取/);
      expect(calls).toBe(1);
      expect(svc.overview(now).collect.zsxq.lastError).toContain('已暂停自动读取');
      await svc.collectAll(now + 2 * H);
      expect(calls).toBe(1);
      limited = false;
      await expect(svc.collectZsxq(now + 3 * H)).resolves.toMatchObject({ members: 78 });
      expect(calls).toBe(2);
      await expect(svc.collectZsxq(now + 4 * H, { auto: true })).resolves.toMatchObject({ members: 78 });
      expect(calls).toBe(3);
      ms.close();
    });

    it('collectIfStale reads one source after another, skips paused sites and keeps going', async () => {
      const order: string[] = [];
      const ms = new MetricsStore(join(dir, 'm2.sqlite'));
      const svc = new BusinessMetricsService(
        ms, { cdpUrl: 'x', groupId: '123456' }, fetch,
        async () => { order.push('zsxq'); throw new MetricsError('ZSXQ_NOT_LOGGED_IN', '星球未登录'); },
        { cdpUrl: 'x' }, async () => { order.push('wechat'); return { followers: 1, readers: null, shares: null, newFollowers: null, articles: null, statDate: null }; },
        { cdpUrl: 'x' }, async () => { order.push('xhs'); return { followers: 1, likesAndCollects: null, periodFrom: null, periodTo: null, impressions: 1, views: null, ctrPct: null, likes: null, comments: null, collects: null, shares: null, netFollowers: null, profileVisits: null, updatedAt: null }; },
      );
      svc.gate = new CollectGate(store);
      await svc.collectIfStale(now);
      expect(order).toEqual(['zsxq', 'wechat', 'xhs']);
      order.length = 0;
      await svc.collectIfStale(now + H);
      expect(order).toEqual([]);
      ms.close();
    });
  });

  describe('income service', () => {
    const row = (period: string): IncomeRow => ({ source: 'zsxq', period, kind: 'membership', amountFen: 7920 });
    it('reads sequentially, respects pauses for automatic reads, lets a manual click through (at most once per 10 minutes) and lifts the pause', async () => {
      const calls: string[] = [];
      let zsxqLimited = false;
      const svc = new IncomeReportService({
        store: new IncomeStore(store),
        gate: new CollectGate(store),
        collectors: {
          zsxq: async () => {
            calls.push('zsxq');
            if (zsxqLimited) throw new MetricsError('ZSXQ_RATE_LIMITED', '星球访问太频繁');
            return [row('2026-10-09')];
          },
          wechat: async () => { calls.push('wechat'); return { rows: [], extra: {} }; },
        },
      });
      zsxqLimited = false;
      await svc.getOverview({ now });
      expect(calls).toEqual(['zsxq', 'wechat']);
      calls.length = 0;
      // a day later the automatic read hits a rate limit on 星球 → paused; the other two are still read
      zsxqLimited = true;
      const a = await svc.getOverview({ now: now + 25 * H });
      expect(calls).toEqual(['zsxq', 'wechat']);
      expect(a.channels.find((c) => c.source === 'zsxq')?.error).toContain('星球访问太频繁');
      calls.length = 0;
      // the weekly job (auto + refresh) respects the pause: 星球 is not touched, the others are read
      const w = await svc.getOverview({ now: now + 26 * H, refresh: true, auto: true });
      expect(calls).toEqual(['wechat']);
      expect(w.channels.find((c) => c.source === 'zsxq')?.error).toContain('已暂停自动读取');
      calls.length = 0;
      // manual click: goes through even while paused (and lifts the pause), but not twice within 10 minutes
      zsxqLimited = false;
      const m = await svc.getOverview({ now: now + 27 * H, refresh: true });
      expect(calls).toEqual(['zsxq', 'wechat']);
      expect(m.channels.find((c) => c.source === 'zsxq')).toMatchObject({ total: 79.2, error: null });
      calls.length = 0;
      await svc.getOverview({ now: now + 27 * H + 5 * 60_000, refresh: true });
      expect(calls).toEqual([]);
      await svc.getOverview({ now: now + 27 * H + 11 * 60_000, refresh: true });
      expect(calls).toHaveLength(2);
      calls.length = 0;
      await svc.getOverview({ now: now + 60 * H, refresh: true, auto: true });
      expect(calls).toEqual(['zsxq', 'wechat']);
    });
  });

  describe('content service', () => {
    const art = (readUv: number): WechatArticle => ({ msgId: 1, itemIdx: 1, title: 't', publishDate: '2026-09-01', readUv, daily: [], dailyEnd: null, link: null });
    it('reads at most once a day automatically, pauses after a login problem, and a manual read needs 10 minutes between clicks', async () => {
      const workStore = store;
      let calls = 0;
      let loggedOut = false;
      const svc = new ContentPerformanceService({
        store: new ContentPerformanceStore(workStore),
        gate: new CollectGate(workStore),
        collect: async () => {
          calls += 1;
          if (loggedOut) throw new MetricsError('WECHAT_NOT_LOGGED_IN', '公众号后台未登录');
          return [art(100 + calls)];
        },
        fetchPages: async () => [],
      });
      await svc.getOverview({ now });
      expect(calls).toBe(1);
      await svc.getOverview({ now: now + 23 * H });
      expect(calls).toBe(1);
      loggedOut = true;
      const a = await svc.getOverview({ now: now + 25 * H });
      expect(calls).toBe(2);
      expect(a.source.error).toBe('公众号后台未登录');
      const b = await svc.getOverview({ now: now + 26 * H });
      expect(calls).toBe(2);
      expect(b.source.error).toContain('已暂停自动读取');
      loggedOut = false;
      await svc.getOverview({ now: now + 27 * H, refresh: true });
      expect(calls).toBe(3);
      await svc.getOverview({ now: now + 27 * H + 60_000, refresh: true });
      expect(calls).toBe(3);
    });
  });
});
