import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enabledPluginIds, pluginsInfo, registerPlugins } from '../src/plugins';
import { BusinessMetricsService, MetricsStore } from '../src/services/businessMetrics';
import { WorkLogService, WorkLogStore } from '../src/services/workLog';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'opc-plugins-'));
  dirs.push(d);
  return d;
}
function makeWorkLog(): WorkLogService {
  return new WorkLogService(new WorkLogStore(join(tmp(), 'w.sqlite')));
}
async function serve(app: express.Express): Promise<{ base: string; close: () => Promise<void> }> {
  const server = app.listen(0);
  await new Promise<void>((r) => server.on('listening', r));
  const port = (server.address() as AddressInfo).port;
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(() => r())) };
}

afterEach(() => {
  vi.unstubAllEnvs();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('plugin registry', () => {
  it('parses WORKBENCH_PLUGINS defensively and only keeps known ids', () => {
    expect(enabledPluginIds({})).toEqual([]);
    expect(enabledPluginIds({ WORKBENCH_PLUGINS: 'openclaw' })).toEqual(['openclaw']);
    expect(enabledPluginIds({ WORKBENCH_PLUGINS: ' openclaw , unknown ,,' })).toEqual(['openclaw']);
    expect(enabledPluginIds({ WORKBENCH_PLUGINS: 'unknown' })).toEqual([]);
  });

  it('always lists available plugins, enabled or not', () => {
    expect(pluginsInfo({}).available.map((p) => p.id)).toContain('openclaw');
    expect(pluginsInfo({ WORKBENCH_PLUGINS: 'openclaw' }).enabled).toEqual(['openclaw']);
  });
});

describe('plugin routes', () => {
  it('returns 404 for /api/openclaw/* when the plugin is disabled', async () => {
    const app = express();
    registerPlugins(app, { workLog: makeWorkLog() }, {});
    const { base, close } = await serve(app);
    try {
      const plugins = await fetch(`${base}/api/plugins`).then((r) => r.json());
      expect(plugins.enabled).toEqual([]);
      expect(plugins.available.map((p: { id: string }) => p.id)).toContain('openclaw');
      expect((await fetch(`${base}/api/openclaw/overview`)).status).toBe(404);
      expect((await fetch(`${base}/api/openclaw/skills`)).status).toBe(404);
    } finally {
      await close();
    }
  });

  it('serves demo data for /api/openclaw/* when enabled in demo mode without touching ~/.openclaw', async () => {
    vi.stubEnv('WORKBENCH_DEMO_MODE', 'true');
    const app = express();
    registerPlugins(app, { workLog: makeWorkLog() }, { WORKBENCH_PLUGINS: 'openclaw', WORKBENCH_DEMO_MODE: 'true' });
    const { base, close } = await serve(app);
    try {
      const plugins = await fetch(`${base}/api/plugins`).then((r) => r.json());
      expect(plugins.enabled).toEqual(['openclaw']);
      expect(plugins.demo).toBe(true);
      const overview = await fetch(`${base}/api/openclaw/overview?days=14`).then((r) => {
        expect(r.status).toBe(200);
        return r.json();
      });
      expect(overview.days).toHaveLength(14);
      expect(overview.agents.length).toBeGreaterThan(0);
      expect(overview.publishActivity.length).toBeGreaterThan(0);
      const skills = await fetch(`${base}/api/openclaw/skills`).then((r) => {
        expect(r.status).toBe(200);
        return r.json();
      });
      expect(skills.skills.length).toBeGreaterThan(0);
    } finally {
      await close();
    }
  });
});

describe('demo mode keeps collectors off', () => {
  it('never invokes any collector or exec runner when WORKBENCH_DEMO_MODE=true', async () => {
    vi.stubEnv('WORKBENCH_DEMO_MODE', 'true');
    const dir = tmp();
    const store = new MetricsStore(join(dir, 'm.sqlite'));
    const boom = () => Promise.reject(new Error('collector must not run'));
    const svc = new BusinessMetricsService(
      store,
      {},
      fetch,
      boom,
      {},
      boom,
      {},
      boom,
    );

    await expect(svc.collectIfStale()).resolves.toEqual([]);
    await expect(svc.collectAll()).resolves.toBeUndefined();
    await expect(svc.collectZsxq()).rejects.toThrow('演示模式');
    await expect(svc.collectWechat()).rejects.toThrow('演示模式');
    await expect(svc.collectXhs()).rejects.toThrow('演示模式');

    const overview = svc.overview();
    const ids = overview.metrics.map((m) => m.id);
    expect(ids).toContain('wechat_followers');
    expect(overview.metrics.find((m) => m.id === 'wechat_followers')!.series.length).toBeGreaterThan(5);
    expect(overview.metrics.find((m) => m.id === 'demo_revenue')!.latest).not.toBeNull();
  });

  it('still refuses collectors when unconfigured (no env at all)', async () => {
    const store = new MetricsStore(join(tmp(), 'm.sqlite'));
    const calls: string[] = [];
    const spy = async () => {
      calls.push('ran');
      return Promise.reject(new Error('ran'));
    };
    const svc = new BusinessMetricsService(store, {}, fetch, spy, {}, spy, {}, spy);
    await expect(svc.collectIfStale()).resolves.toEqual([]);
    await expect(svc.collectAll()).resolves.toBeUndefined();
    expect(calls).toEqual([]);
    expect(store.series('wechat_followers', 5)).toEqual([]);
  });
});
