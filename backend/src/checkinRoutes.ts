import type { Express, Response } from 'express';
import { CheckinError, CheckinService } from './services/checkin';
import { WorkLogError, type WorkLogService } from './services/workLog';

function sendError(res: Response, e: unknown): void {
  if (e instanceof CheckinError || e instanceof WorkLogError) {
    res.status(400).json({ code: e.code, message: e.message });
    return;
  }
  res.status(500).json({ code: 'CHECKIN_ERROR', message: '每日打卡暂时不可用' });
}

/** Daily check-in API. Ticking writes a work-log entry into the local SQLite file only. */
export function registerCheckinRoutes(app: Express, deps: { workLog: WorkLogService; service?: CheckinService }): CheckinService {
  const service = deps.service ?? new CheckinService(deps.workLog);

  app.get('/api/checkin/overview', (req, res) => {
    try {
      res.json(service.overview(typeof req.query.date === 'string' ? req.query.date : undefined));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/checkin/toggle', (req, res) => {
    try {
      res.json(service.setChecked(req.body ?? {}));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/checkin/minutes', (req, res) => {
    try {
      res.json(service.setMinutes(req.body ?? {}));
    } catch (e) {
      sendError(res, e);
    }
  });

  return service;
}
