import { createContext, useContext, useEffect, useState, lazy, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react';
import { Robot } from 'pixelarticons/react/Robot.js';
import { api } from '../api/client';

/**
 * 前端插件注册表：每个可选集成一个 manifest。
 * 后端用 WORKBENCH_PLUGINS=<id> 启用（GET /api/plugins 返回 enabled 列表）；
 * 未启用的插件不出现在导航里，也不会注册路由或调用它的 API。
 */
export interface FrontendPlugin {
  /** 与后端插件 manifest 的 id 一致 */
  id: string;
  /** 一级导航名称 */
  navLabel: string;
  route: string;
  icon: ReactNode;
  description: string;
  Page: LazyExoticComponent<ComponentType>;
  /** 只注册路由，不出现在导航里（比如被“自动化”汇总页收纳的 OpenClaw 页面） */
  hideFromNav?: boolean;
  /** 任一列出的后端插件启用就算启用；默认只看自己的 id */
  enabledWhen?: string[];
}

/** 自动化汇总页收纳的后端插件 id */
export const AUTOMATION_SOURCES = ['openclaw', 'workbuddy', 'claude-code'];

export const FRONTEND_PLUGINS: FrontendPlugin[] = [
  {
    id: 'openclaw',
    navLabel: '自动化 · OpenClaw',
    route: '/openclaw',
    icon: <Robot width={22} height={22} />,
    description: '读取本机 OpenClaw 自动化平台的运行状态和技能库（需要另行安装 OpenClaw）',
    Page: lazy(() => import('./openclaw/OpenClawPage')),
    hideFromNav: true,
  },
  {
    id: 'automation',
    navLabel: '自动化',
    route: '/automation',
    icon: <Robot width={22} height={22} />,
    description: '本机各 AI 助手（OpenClaw、WorkBuddy、Claude Code）的自动化任务，按启用的插件分页',
    Page: lazy(() => import('./automation/AutomationPage')),
    enabledWhen: AUTOMATION_SOURCES,
  },
];

export interface PluginsInfo {
  enabled: string[];
  available: Array<{ id: string; name: string; description: string }>;
  /** 后端处于演示模式（WORKBENCH_DEMO_MODE=true） */
  demo: boolean;
}

export const PLUGINS_FALLBACK: PluginsInfo = { enabled: [], available: [], demo: false };

const PluginsContext = createContext<PluginsInfo | null>(null);

export function usePlugins(): PluginsInfo {
  const info = useContext(PluginsContext);
  return info ?? PLUGINS_FALLBACK;
}

export function enabledPlugins(info: PluginsInfo): FrontendPlugin[] {
  const on = new Set(info.enabled);
  return FRONTEND_PLUGINS.filter((p) => (p.enabledWhen ?? [p.id]).some((id) => on.has(id)));
}

/** 启动时先取一次 /api/plugins，再决定导航和路由长什么样；取不到就按“无插件”渲染。 */
export function PluginsProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<PluginsInfo | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .getPlugins()
      .then((r) => { if (alive) setInfo({ enabled: r.enabled, available: r.available, demo: r.demo === true }); })
      .catch(() => { if (alive) setInfo(PLUGINS_FALLBACK); });
    return () => { alive = false; };
  }, []);
  if (!info) return null;
  return <PluginsContext.Provider value={info}>{children}</PluginsContext.Provider>;
}
