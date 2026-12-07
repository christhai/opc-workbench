import type { Express } from 'express';
import { MetricsError } from './services/businessMetrics';
import { ContentPerformanceService, ContentPerformanceStore, collectWechatArticles, defaultWechatArticlesConfig } from './services/contentPerformance';
import { defaultNotionConfig, fetchAllPages } from './services/notionPipeline';
import type { WorkLogService } from './services/workLog';
import type { CollectGate } from './services/collectGate';

/**
 * 内容表现（公众号）API：只读公众号后台“内容分析”的汇总数字；写入只有本机 SQLite（每日快照和你手动指定的来源任务）。
 */
export function registerContentRoutes(app: Express, deps: { workLog: WorkLogService; service?: ContentPerformanceService; gate?: CollectGate }): ContentPerformanceService {
  const service =
    deps.service ??
    new ContentPerformanceService({
      store: new ContentPerformanceStore(deps.workLog.store),
      gate: deps.gate,
      collect: () => collectWechatArticles(defaultWechatArticlesConfig()),
      fetchPages: () => fetchAllPages(defaultNotionConfig()),
    });

  app.get('/api/content/overview', async (req, res) => {
    try {
      res.json(await service.getOverview({ refresh: req.query.refresh === '1' }));
    } catch {
      res.status(500).json({ code: 'CONTENT_ERROR', message: '内容表现暂时不可用' });
    }
  });

  app.put('/api/content/articles/:msgId/:itemIdx/source', (req, res) => {
    try {
      const key = req.body?.sourceKey;
      service.setSource(req.params.msgId, req.params.itemIdx, key === undefined || key === '' ? null : key);
      res.json({ ok: true });
    } catch (e) {
      if (e instanceof MetricsError) res.status(400).json({ code: e.code, message: e.message });
      else res.status(500).json({ code: 'CONTENT_ERROR', message: '内容表现暂时不可用' });
    }
  });

  return service;
}
