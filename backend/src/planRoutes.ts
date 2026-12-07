import type { Express } from 'express';
import { PlanService } from './services/weeklyPlanStore';
import { WorkLogError, type WorkLogService } from './services/workLog';

/** Weekly time plan API (UI reads/writes it; reports and OpenClaw read it). Writes only to the local SQLite file. */
export function registerPlanRoutes(app: Express, deps: { workLog: WorkLogService; service?: PlanService }): PlanService {
  const service = deps.service ?? new PlanService(deps.workLog.store);

  app.get('/api/plan', (_req, res) => {
    try {
      res.json(service.get());
    } catch {
      res.status(500).json({ code: 'PLAN_ERROR', message: '时间计划暂时不可用' });
    }
  });

  app.put('/api/plan', (req, res) => {
    try {
      res.json(service.put(req.body ?? {}));
    } catch (e) {
      if (e instanceof WorkLogError) res.status(400).json({ code: e.code, message: e.message });
      else res.status(500).json({ code: 'PLAN_ERROR', message: '时间计划暂时不可用' });
    }
  });

  return service;
}
