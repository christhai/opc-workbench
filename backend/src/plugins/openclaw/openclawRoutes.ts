import type { Express } from 'express';
import { OpenclawConsoleService } from './openclawConsole';

export interface RegisterOpenclawRoutesOptions {
  service?: OpenclawConsoleService;
}

/** Read-only OpenClaw console API. There are intentionally no POST/PUT/DELETE routes here. */
export function registerOpenclawRoutes(app: Express, options: RegisterOpenclawRoutesOptions = {}): OpenclawConsoleService {
  const service = options.service ?? new OpenclawConsoleService();

  app.get('/api/openclaw/overview', async (req, res) => {
    try {
      const days = Number(req.query.days ?? 14);
      res.json(await service.getOverview(Number.isFinite(days) ? days : 14));
    } catch {
      res.status(500).json({ code: 'OPENCLAW_CONSOLE_ERROR', message: 'OpenClaw 控制台数据暂时不可用' });
    }
  });

  return service;
}
