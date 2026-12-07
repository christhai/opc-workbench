import type { Express, NextFunction, Request, Response } from 'express';
import { CheckinError, type CheckinService } from './services/checkin';
import { AgentApiError, AgentApiService, RateLimiter, checkAgentAuth } from './services/agentApi';
import { WorkLogError, type WorkLogService } from './services/workLog';
import { REPORT_TYPES, buildReport, type ReportDeps, type ReportType } from './services/agentReport';
import type { WeeklyReviewService } from './services/weeklyReview';

function sendError(res: Response, e: unknown): void {
  if (e instanceof AgentApiError) {
    res.status(e.status).json({ code: e.code, message: e.message });
    return;
  }
  if (e instanceof WorkLogError || e instanceof CheckinError) {
    res.status(400).json({ code: e.code, message: e.message });
    return;
  }
  res.status(500).json({ code: 'AGENT_API_ERROR', message: 'Agent 接口暂时不可用' });
}

/** Token-protected API for local AI agents (OpenClaw, Claude Code, WorkBuddy, ...). Browsers are refused; see services/agentApi.ts. */
export function registerAgentRoutes(
  app: Express,
  deps: { workLog: WorkLogService; checkin: CheckinService; token?: string | null; service?: AgentApiService; report?: Omit<ReportDeps, 'work' | 'checkin'>; reviews?: WeeklyReviewService },
): AgentApiService {
  const service = deps.service ?? new AgentApiService(deps.workLog, deps.checkin);
  const token = deps.token === undefined ? process.env.WORKBENCH_AGENT_TOKEN?.trim() || null : deps.token;
  const limiter = new RateLimiter(120, 5 * 60_000);

  const guard = (req: Request, res: Response, next: NextFunction) => {
    const auth = checkAgentAuth({ authorization: req.headers.authorization, origin: req.headers.origin }, token);
    if (!auth.ok) {
      res.status(auth.status).json({ code: auth.code, message: auth.message });
      return;
    }
    if (!limiter.allow()) {
      res.status(429).json({ code: 'RATE_LIMITED', message: '请求过于频繁，请稍后再试' });
      return;
    }
    next();
  };

  app.get('/api/agent/options', guard, (_req, res) => {
    try {
      res.json(service.options());
    } catch (e) {
      sendError(res, e);
    }
  });

  app.get('/api/agent/summary', guard, (req, res) => {
    try {
      res.json(service.summary(typeof req.query.date === 'string' ? req.query.date : undefined));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/agent/worklog', guard, (req, res) => {
    try {
      res.json(service.addWork(req.body ?? {}));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.delete('/api/agent/worklog/:id', guard, (req, res) => {
    try {
      res.json(service.undoWork(req.params.id));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.get('/api/agent/report', guard, async (req, res) => {
    if (!deps.report) {
      res.status(503).json({ code: 'REPORT_DISABLED', message: '报告功能没有启用' });
      return;
    }
    const type = (typeof req.query.type === 'string' ? req.query.type : 'weekly') as ReportType;
    if (!REPORT_TYPES.includes(type)) {
      res.status(400).json({ code: 'BAD_REPORT_TYPE', message: `type 必须是 ${REPORT_TYPES.join('、')} 之一` });
      return;
    }
    try {
      if (req.query.collect === '1') {
        // 一个接一个读（不同时访问同一个网站），遵守“暂停自动读取”
        await deps.report.metrics.collectAll();
        await deps.report.income?.getOverview({ refresh: true, auto: true }).catch(() => undefined);
      }
      const report = await buildReport({ work: deps.workLog, checkin: deps.checkin, ...deps.report }, type, { force: req.query.force === '1' });
      if (type === 'weekly') deps.reviews?.recordSnapshot(report);
      res.json(report);
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/agent/checkin', guard, (req, res) => {
    try {
      res.json(service.setCheckin(req.body ?? {}));
    } catch (e) {
      sendError(res, e);
    }
  });

  return service;
}
