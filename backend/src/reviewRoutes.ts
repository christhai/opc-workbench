import type { Express, Response } from 'express';
import { buildReport, type ReportDeps } from './services/agentReport';
import { WeeklyReviewService } from './services/weeklyReview';
import { WorkLogError, type WorkLogService } from './services/workLog';

function sendError(res: Response, e: unknown): void {
  if (e instanceof WorkLogError) {
    res.status(400).json({ code: e.code, message: e.message });
    return;
  }
  res.status(500).json({ code: 'REVIEW_ERROR', message: '周报与复盘暂时不可用' });
}

/**
 * Weekly report + review pages (UI). The report is the same data OpenClaw reads (`/api/agent/report`);
 * writes go to the local SQLite file only (your own review text and an automatic weekly snapshot of key numbers).
 */
export function registerReviewRoutes(app: Express, deps: { workLog: WorkLogService; report: Omit<ReportDeps, 'work' | 'checkin'> & { checkin: ReportDeps['checkin'] }; service?: WeeklyReviewService }): WeeklyReviewService {
  const service = deps.service ?? new WeeklyReviewService(deps.workLog.store);

  app.get('/api/report/weekly', async (req, res) => {
    try {
      if (req.query.collect === '1') {
        await deps.report.metrics.collectAll(Date.now(), { auto: false });
        await deps.report.income?.getOverview({ refresh: true }).catch(() => undefined);
      }
      const report = await buildReport({ work: deps.workLog, ...deps.report }, 'weekly', { force: req.query.collect === '1' });
      service.recordSnapshot(report);
      res.json({ report, reviews: service.list(12), snapshots: service.snapshots(12) });
    } catch (e) {
      sendError(res, e);
    }
  });

  app.put('/api/reviews/:week', (req, res) => {
    try {
      res.json({ ok: true, review: service.put(req.params.week, req.body ?? {}) });
    } catch (e) {
      sendError(res, e);
    }
  });

  return service;
}
