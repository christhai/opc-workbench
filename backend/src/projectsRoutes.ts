import type { Express, Response } from 'express';
import { join } from 'node:path';
import { DATA_DIR } from './db';
import type { CeoHubService } from './services/ceoHub';
import type { BusinessMetricsService } from './services/businessMetrics';
import { ProjectError, ProjectsService, ProjectsStore, loadProjectDefs, xhsChannelStats } from './services/projects';
import type { WorkLogService } from './services/workLog';

const STATUS: Record<string, number> = { NOT_FOUND: 404 };

function sendError(res: Response, e: unknown): void {
  if (e instanceof ProjectError) {
    res.status(STATUS[e.code] ?? 400).json({ code: e.code, message: e.message });
    return;
  }
  res.status(500).json({ code: 'PROJECTS_ERROR', message: '项目数据暂时不可用' });
}

/** 项目 API：每周 5 个数字存在工作台自己的 SQLite；任务进度读 Notion（只读）。 */
export function registerProjectsRoutes(app: Express, deps: { workLog: WorkLogService; ceo: CeoHubService; metrics?: BusinessMetricsService; service?: ProjectsService }): ProjectsService {
  const service =
    deps.service ?? new ProjectsService(loadProjectDefs(join(DATA_DIR, 'projects.json')), new ProjectsStore(deps.workLog.store), (epic) => deps.ceo.epicTasks(epic), (channel) => (channel === '小红书' && deps.metrics ? xhsChannelStats((m) => deps.metrics!.store.series(m, 1)[0]) : null));

  app.get('/api/projects', async (_req, res) => {
    try {
      res.json({ projects: await service.getProjects() });
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/projects/:id/weekly', async (req, res) => {
    try {
      res.json(await service.recordWeekly(req.params.id, req.body ?? {}));
    } catch (e) {
      sendError(res, e);
    }
  });

  return service;
}
