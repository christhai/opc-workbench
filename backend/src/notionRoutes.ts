import type { Express } from 'express';
import { NotionPipelineService } from './services/notionPipeline';

export interface RegisterNotionRoutesOptions {
  service?: NotionPipelineService;
}

/** Read-only content pipeline API (Notion metadata only). */
export function registerNotionRoutes(app: Express, options: RegisterNotionRoutesOptions = {}): NotionPipelineService {
  const service = options.service ?? new NotionPipelineService();

  app.get('/api/notion/pipeline', async (req, res) => {
    try {
      res.json(await service.getOverview(req.query.refresh === '1'));
    } catch {
      res.status(500).json({ code: 'NOTION_PIPELINE_ERROR', message: '内容流水线数据暂时不可用' });
    }
  });

  return service;
}
