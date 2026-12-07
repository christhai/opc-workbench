import type { Express } from 'express';
import { IncomeReportService, IncomeStore, collectWechatIncome, collectZsxqIncome, defaultIncomeConfig } from './services/incomeReport';
import type { WorkLogService } from './services/workLog';
import type { CollectGate } from './services/collectGate';

/** 经营收入报表 API：只读后台汇总；本机只保存按天/按结算期汇总的金额。 */
export function registerIncomeRoutes(app: Express, deps: { workLog: WorkLogService; service?: IncomeReportService; gate?: CollectGate }): IncomeReportService {
  const cfg = defaultIncomeConfig();
  const service =
    deps.service ??
    new IncomeReportService({
      store: new IncomeStore(deps.workLog.store),
      gate: deps.gate,
      // Unconfigured sources are left out entirely so they never touch the CDP browser.
      collectors: {
        ...(cfg.cdpUrl && cfg.zsxqGroupId ? { zsxq: () => collectZsxqIncome(cfg) } : {}),
        ...(cfg.cdpUrl ? { wechat: () => collectWechatIncome(cfg) } : {}),
      },
    });

  app.get('/api/income/overview', async (req, res) => {
    try {
      res.json(await service.getOverview({ refresh: req.query.refresh === '1' }));
    } catch {
      res.status(500).json({ code: 'INCOME_ERROR', message: '经营收入暂时不可用' });
    }
  });

  return service;
}
