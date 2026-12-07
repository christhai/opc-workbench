import type { Express, Response } from 'express';
import { join } from 'node:path';
import { DATA_DIR } from './db';
import { CeoHubError, CeoHubService, defaultCeoHubConfig } from './services/ceoHub';
import type { WorkMixService } from './services/workMix';

const STATUS: Record<string, number> = { NOT_CONFIGURED: 503, NOTION_ERROR: 502, FORBIDDEN: 403 };

function sendError(res: Response, e: unknown): void {
  if (e instanceof CeoHubError) {
    res.status(STATUS[e.code] ?? 400).json({ code: e.code, message: e.message });
    return;
  }
  res.status(500).json({ code: 'CEO_HUB_ERROR', message: 'OPC 经营规划页暂时不可用' });
}

/** OPC 经营规划页 API：读 Notion 经营中枢；写只限于新增要点、改要点状态。 */
export function registerCeoRoutes(app: Express, options: { service?: CeoHubService; workMix?: () => WorkMixService | undefined } = {}): CeoHubService {
  const service = options.service ?? new CeoHubService(defaultCeoHubConfig(join(DATA_DIR, 'ceo-hub.json')));

  app.get('/api/ceo/overview', async (req, res) => {
    try {
      res.json(await service.getOverview({ refresh: req.query.refresh === '1' }));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.get('/api/ceo/workmix', async (req, res) => {
    try {
      const svc = options.workMix?.();
      if (!svc) {
        res.status(503).json({ code: 'NOT_READY', message: '工作内容分布还没准备好' });
        return;
      }
      res.json(await svc.get({ refresh: req.query.refresh === '1' }));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/ceo/notes', async (req, res) => {
    try {
      res.status(201).json(await service.addNote(req.body ?? {}));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.patch('/api/ceo/notes/:id', async (req, res) => {
    try {
      res.json(await service.setNoteStatus(req.params.id, req.body?.status));
    } catch (e) {
      sendError(res, e);
    }
  });

  return service;
}
