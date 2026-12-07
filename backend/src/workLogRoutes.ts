import type { Express, Response } from 'express';
import { join } from 'node:path';
import { DATA_DIR } from './db';
import { ensurePrivateFile } from './config/filePermissions';
import { WorkLogError, WorkLogService, WorkLogStore } from './services/workLog';

export function defaultWorkLogService(): WorkLogService {
  const path = join(DATA_DIR, 'work-log.sqlite');
  const store = new WorkLogStore(path);
  ensurePrivateFile(path);
  return new WorkLogService(store);
}

function sendError(res: Response, e: unknown): void {
  if (e instanceof WorkLogError) {
    const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'CHECKIN_LINKED' ? 409 : 400;
    res.status(status).json({ code: e.code, message: e.message });
    return;
  }
  res.status(500).json({ code: 'WORKLOG_ERROR', message: '工作量记录暂时不可用' });
}

/** Work-hours log. Writes only to the workbench's own local SQLite file. */
export function registerWorkLogRoutes(app: Express, options: { service?: WorkLogService } = {}): WorkLogService {
  const service = options.service ?? defaultWorkLogService();

  app.get('/api/worklog/overview', (req, res) => {
    try {
      res.json(service.overview(Number(req.query.days ?? 60)));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/worklog/entry', (req, res) => {
    try {
      res.json({ ok: true, entry: service.add(req.body ?? {}) });
    } catch (e) {
      sendError(res, e);
    }
  });

  app.patch('/api/worklog/entry/:id', (req, res) => {
    try {
      res.json({ ok: true, entry: service.update(req.params.id, req.body ?? {}) });
    } catch (e) {
      sendError(res, e);
    }
  });

  app.delete('/api/worklog/entry/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ code: 'BAD_ID', message: 'id 无效' });
      return;
    }
    try {
      res.json({ ok: service.remove(id) });
    } catch (e) {
      sendError(res, e);
    }
  });

  return service;
}
