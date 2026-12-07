import type { Express } from 'express';
import { join } from 'node:path';
import { DATA_DIR } from '../../db';
import { SkillsOverviewService, SkillsStore, defaultSkillsConfig } from './skillsOverview';
import type { WorkLogService } from '../../services/workLog';

/** OpenClaw 技能总览 API（只读）。快照和变更记录只存在工作台自己的 SQLite 里。 */
export function registerSkillsRoutes(app: Express, deps: { workLog: WorkLogService; service?: SkillsOverviewService }): SkillsOverviewService {
  const config = defaultSkillsConfig();
  // 手写的中文摘要和“是不是自己写的”的手动指定放在 data/skills-overrides.json（可选）
  const service = deps.service ?? new SkillsOverviewService(new SkillsStore(deps.workLog.store), { ...config, overridesPath: config.overridesPath ?? join(DATA_DIR, 'skills-overrides.json') });

  app.get('/api/openclaw/skills', (req, res) => {
    try {
      res.json(service.getOverview({ refresh: req.query.refresh === '1' }));
    } catch {
      res.status(500).json({ code: 'SKILLS_ERROR', message: '技能总览暂时不可用' });
    }
  });

  return service;
}
