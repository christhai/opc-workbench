import type { Express } from 'express';
import { ProductPortfolioService, type PortfolioOverview } from './services/productPortfolio';
import { defaultNotionConfig, type NotionPipelineService } from './services/notionPipeline';
import type { OpenclawConsoleService } from './plugins/openclaw/openclawConsole';
import type { BusinessMetricsService } from './services/businessMetrics';

export interface RegisterProductRoutesOptions {
  portfolio?: ProductPortfolioService;
  notionPipeline?: NotionPipelineService;
  openclaw?: OpenclawConsoleService;
  metrics?: BusinessMetricsService;
}

export interface ProductPortfolioHandle {
  portfolio: ProductPortfolioService;
  /** Same data as GET /api/products/overview (including the extra signals from content backlog, agents and metrics). */
  getOverview: (force?: boolean) => Promise<PortfolioOverview>;
}

/** Read-only product portfolio API. */
export function registerProductRoutes(app: Express, options: RegisterProductRoutesOptions = {}): ProductPortfolioHandle {
  const portfolio = options.portfolio ?? new ProductPortfolioService(defaultNotionConfig());

  const getOverview = async (force = false): Promise<PortfolioOverview> => {
    const [content, agents] = await Promise.allSettled([
      options.notionPipeline ? options.notionPipeline.getOverview() : Promise.reject(new Error('n/a')),
      options.openclaw ? options.openclaw.getOverview(14) : Promise.reject(new Error('n/a')),
    ]);
    const contentBacklog = content.status === 'fulfilled' && content.value.source.ok ? { draftBacklog: content.value.totals.draftBacklog, staleDrafts: content.value.totals.staleDrafts } : null;
    const agentSuccess = agents.status === 'fulfilled' ? agents.value.agents.map((a) => ({ id: a.id, successRate7d: a.successRate7d })) : null;
    const latest = (id: string) => options.metrics?.store.series(id, 1)[0]?.value ?? null;
    const membership = options.metrics ? { valid: latest('zsxq_valid_members'), expired: latest('zsxq_expired'), renewIncome: latest('zsxq_renew_income'), totalIncome: latest('zsxq_income_total') } : null;
    return portfolio.getOverview({ contentBacklog, agentSuccess, membership }, force);
  };

  app.get('/api/products/overview', async (req, res) => {
    try {
      res.json(await getOverview(req.query.refresh === '1'));
    } catch {
      res.status(500).json({ code: 'PRODUCT_PORTFOLIO_ERROR', message: '产品管理数据暂时不可用' });
    }
  });

  return { portfolio, getOverview };
}
