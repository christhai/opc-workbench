import type { Express } from 'express';
import { join } from 'node:path';
import { DATA_DIR } from './db';
import { ensurePrivateFile } from './config/filePermissions';
import { BusinessMetricsService, MetricsError, MetricsStore } from './services/businessMetrics';

export interface RegisterMetricsRoutesOptions {
  service?: BusinessMetricsService;
}

export function defaultMetricsService(): BusinessMetricsService {
  const path = join(DATA_DIR, 'business-metrics.sqlite');
  const store = new MetricsStore(path);
  ensurePrivateFile(path);
  return new BusinessMetricsService(store);
}

function sendError(res: import('express').Response, e: unknown): void {
  if (e instanceof MetricsError) {
    const status = ['UNKNOWN_METRIC', 'BAD_DATE', 'FUTURE_DATE', 'OLD_DATE', 'BAD_VALUE', 'NOT_MANUAL', 'BAD_SOURCE'].includes(e.code) ? 400 : 502;
    res.status(status).json({ code: e.code, message: e.message });
    return;
  }
  res.status(500).json({ code: 'METRICS_ERROR', message: '指标服务暂时不可用' });
}

/**
 * Business metrics API. The only writes go to the workbench's own local SQLite file
 * (manual entries + auto-collected 社群 statistics); nothing is sent to external systems.
 */
export function registerMetricsRoutes(app: Express, options: RegisterMetricsRoutesOptions = {}): BusinessMetricsService {
  const service = options.service ?? defaultMetricsService();

  app.get('/api/metrics/overview', (_req, res) => {
    try {
      res.json(service.overview());
      // In demo mode no live collector ever runs — the demo layer serves synthetic data.
      if (process.env.WORKBENCH_DEMO_MODE !== 'true') void service.collectIfStale().catch(() => undefined);
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/metrics/entry', (req, res) => {
    try {
      const entry = service.record(req.body ?? {});
      res.json({ ok: true, entry });
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/metrics/collect', async (req, res) => {
    const source = req.body?.source ?? 'all';
    if (process.env.WORKBENCH_DEMO_MODE === 'true') {
      // 演示模式：没有真实采集，直接补一遍演示数据即可
      service.seedDemo();
      res.json({ ok: true, errors: [], overview: service.overview() });
      return;
    }
    if (!['zsxq', 'wechat', 'xhs', 'all'].includes(source)) {
      res.status(400).json({ code: 'BAD_SOURCE', message: 'source 必须是 zsxq、wechat、xhs 或 all' });
      return;
    }
    const jobs: Array<[string, () => Promise<unknown>]> = [];
    if (source === 'zsxq' || source === 'all') jobs.push(['zsxq', () => service.collectZsxq()]);
    if (source === 'wechat' || source === 'all') jobs.push(['wechat', () => service.collectWechat()]);
    if (source === 'xhs' || source === 'all') jobs.push(['xhs', () => service.collectXhs()]);
    const results = await Promise.allSettled(jobs.map(([, go]) => go()));
    const errors = results.flatMap((r, i) => (r.status === 'rejected' ? [{ source: jobs[i][0], message: r.reason instanceof MetricsError ? r.reason.message : '采集失败' }] : []));
    res.status(errors.length === results.length && errors.length > 0 ? 502 : 200).json({ ok: errors.length === 0, errors, overview: service.overview() });
  });

  return service;
}
