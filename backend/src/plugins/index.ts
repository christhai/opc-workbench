import type { Express } from 'express';
import type { WorkLogService } from '../services/workLog';
import type { OpenclawConsoleService } from './openclaw/openclawConsole';
import type { SkillsOverviewService } from './openclaw/skillsOverview';
import { registerOpenclawRoutes } from './openclaw/openclawRoutes';
import { registerSkillsRoutes } from './openclaw/skillsRoutes';
import { demoOpenclawOverview, demoSkillsOverview } from './openclaw/demoData';
import { demoWorkbuddyOverview, readWorkbuddyOverview } from './workbuddy/workbuddyAutomations';
import { demoClaudeCodeOverview, readClaudeCodeOverview } from './claudecode/claudeCodeTasks';

/**
 * 插件注册表：每个可选集成一个 manifest。启用方式是在 backend/.env.local 里设
 *   WORKBENCH_PLUGINS=openclaw
 * （逗号分隔多个；默认全关）。未启用的插件不会注册路由，也不会去读它依赖的本地服务。
 * 新增插件见 docs/PLUGINS.md。
 */
export interface PluginManifest {
  id: string;
  name: string;
  description: string;
  /** 注册路由；返回值可在 registerPlugins 的结果里取到（比如 openclaw 的 console 服务） */
  register(app: Express, deps: PluginDeps): unknown;
}

export interface PluginDeps {
  workLog: WorkLogService;
}

/** 插件注册结果的统一形状；各插件把别的模块要用的句柄放进来。 */
export interface OpenclawHandle {
  console: OpenclawConsoleService;
}

export const PLUGINS: PluginManifest[] = [
  {
    id: 'openclaw',
    name: 'OpenClaw 自动化',
    description: '读取本机 OpenClaw 自动化平台的运行状态、定时任务和技能库（只读；需要另行安装 OpenClaw）',
    register(app, deps): OpenclawHandle {
      // 演示模式：用虚构数据顶上去，绝不碰 ~/.openclaw 或 openclaw CLI。
      if (process.env.WORKBENCH_DEMO_MODE === 'true') {
        const consoleStub = { getOverview: async (days?: number) => demoOpenclawOverview(days ?? 14) } as unknown as OpenclawConsoleService;
        const skillsStub = { getOverview: () => demoSkillsOverview() } as unknown as SkillsOverviewService;
        const console = registerOpenclawRoutes(app, { service: consoleStub });
        registerSkillsRoutes(app, { workLog: deps.workLog, service: skillsStub });
        return { console };
      }
      const console = registerOpenclawRoutes(app);
      registerSkillsRoutes(app, { workLog: deps.workLog });
      return { console };
    },
  },
  {
    id: 'workbuddy',
    name: 'WorkBuddy 自动化',
    description: '读取本机 WorkBuddy 的自动化任务（名称、调度、模型、技能、近期运行；只读，不读提示词；需要另行安装 WorkBuddy）',
    register(app) {
      app.get('/api/workbuddy/overview', (req, res) => {
        const days = Number(req.query.days ?? 14);
        const n = Number.isFinite(days) ? days : 14;
        try {
          res.json(process.env.WORKBENCH_DEMO_MODE === 'true' ? demoWorkbuddyOverview(n) : readWorkbuddyOverview(n));
        } catch {
          res.status(500).json({ code: 'WORKBUDDY_ERROR', message: 'WorkBuddy 数据暂时不可用' });
        }
      });
    },
  },
  {
    id: 'claude-code',
    name: 'Claude Code 定时任务',
    description: '列出本机 Claude Code（Desktop）的定时任务名称和描述（只读，不读提示词；调度和运行记录不在本机文件里）',
    register(app) {
      app.get('/api/claude-code/overview', (req, res) => {
        const days = Number(req.query.days ?? 14);
        const n = Number.isFinite(days) ? days : 14;
        try {
          res.json(process.env.WORKBENCH_DEMO_MODE === 'true' ? demoClaudeCodeOverview(n) : readClaudeCodeOverview(n));
        } catch {
          res.status(500).json({ code: 'CLAUDE_CODE_ERROR', message: 'Claude Code 任务清单暂时不可用' });
        }
      });
    },
  },
];

export function enabledPluginIds(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.WORKBENCH_PLUGINS?.trim() ?? '';
  if (!raw) return [];
  const wanted = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return PLUGINS.filter((p) => wanted.includes(p.id)).map((p) => p.id);
}

export interface PluginsInfo {
  enabled: string[];
  available: Array<{ id: string; name: string; description: string }>;
}

export function pluginsInfo(env: NodeJS.ProcessEnv = process.env): PluginsInfo {
  const enabled = enabledPluginIds(env);
  return {
    enabled,
    available: PLUGINS.map((p) => ({ id: p.id, name: p.name, description: p.description })),
  };
}

export interface RegisteredPlugins {
  info: PluginsInfo;
  /** openclaw 控制台服务（插件启用时才有） */
  openclaw?: OpenclawConsoleService;
}

/**
 * 注册 GET /api/plugins，然后给每个启用的插件挂路由。
 * demo 模式下插件照常注册，但各插件自己负责不碰本地真实资源（openclaw 插件内部处理）。
 */
export function registerPlugins(app: Express, deps: PluginDeps, env: NodeJS.ProcessEnv = process.env): RegisteredPlugins {
  const info = pluginsInfo(env);
  app.get('/api/plugins', (_req, res) => {
    res.json({ ...info, demo: env.WORKBENCH_DEMO_MODE === 'true' });
  });
  let openclaw: OpenclawConsoleService | undefined;
  for (const manifest of PLUGINS) {
    if (!info.enabled.includes(manifest.id)) continue;
    const handle = manifest.register(app, deps);
    if (manifest.id === 'openclaw' && handle && typeof handle === 'object' && 'console' in handle) {
      openclaw = (handle as OpenclawHandle).console;
    }
  }
  return { info, openclaw };
}
