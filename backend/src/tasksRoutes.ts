import type { Express } from 'express';
import { TasksService } from './services/tasksBoard';
import { defaultNotionConfig } from './services/notionPipeline';
import { defaultPortfolioConfig } from './services/productPortfolio';

/** Read-only to-do API backed by the Notion task board. */
export function registerTasksRoutes(app: Express, deps: { service?: TasksService } = {}): TasksService {
  const service = deps.service ?? new TasksService(defaultNotionConfig(), defaultPortfolioConfig());

  app.get('/api/tasks/overview', async (req, res) => {
    try {
      res.json(await service.getOverview(req.query.refresh === '1'));
    } catch {
      res.status(500).json({ code: 'TASKS_ERROR', message: '待办数据暂时不可用' });
    }
  });

  return service;
}
