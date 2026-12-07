import { execFile } from 'node:child_process';
import type { Express } from 'express';
import type { WorkLogService } from './services/workLog';

export interface AgentClientInfo {
  id: string;
  name: string;
  how: string;
}

export type PlatformState = 'configured' | 'unconfigured' | 'planned';

export interface PlatformInfo {
  id: string;
  name: string;
  state: PlatformState;
  detail: string;
  /** 展开后显示的连接 / 排查步骤 */
  steps: string[];
}

/** 补充通道：不替代 CDP，用来覆盖工作台没有内置采集器的站点。 */
export interface SupplementInfo {
  id: string;
  name: string;
  state: 'installed' | 'missing';
  version: string | null;
  detail: string;
  steps: string[];
}

export interface IntegrationsInfo {
  agents: {
    tokenConfigured: boolean;
    lastWriteAt: string | null;
    clients: AgentClientInfo[];
  };
  platforms: PlatformInfo[];
  supplements: SupplementInfo[];
}

const AGENT_CLIENTS: AgentClientInfo[] = [
  { id: 'openclaw', name: 'OpenClaw', how: '在自动化任务或技能里用 curl 调用 /api/agent/worklog；另可启用 openclaw 插件查看它的运行状态' },
  { id: 'claude-code', name: 'Claude Code', how: '让它执行 curl 调用 /api/agent/*；开启 Bash 沙箱时需在用户设置里放行 127.0.0.1:3456' },
  { id: 'workbuddy', name: 'WorkBuddy', how: '上传调用 /api/agent/worklog 的技能；从 Dock 启动的 App 需要用 launchctl setenv 注入 OPC_TOKEN' },
  { id: 'other', name: '其他本机 Agent', how: '能在本机发 HTTP 请求并带 Bearer token 即可' },
];

const has = (v: string | undefined) => Boolean(v?.trim());

const CDP_STEP = '启动采集用 Chrome：运行 ./scripts/start-collect-chrome.sh，并在 backend/.env.local 设置 WORKBENCH_CDP_URL=http://127.0.0.1:9222（详见 docs/CHROME-CDP.md）；用浏览器打开 http://127.0.0.1:9222/json/version 能看到内容才算连通';

/** 平台连接清单：只反映“配置是否存在”，不代表采集已成功；B 站、知乎等尚无采集器，如实标为规划中。 */
export function platformsInfo(env: NodeJS.ProcessEnv = process.env): PlatformInfo[] {
  const cdp = has(env.WORKBENCH_CDP_URL) || has(env.OPENCLAW_CDP_URL) || has(env.CDP_URL);
  const wechatCdp = cdp || has(env.WECHAT_CDP_URL);
  const zsxq = cdp && has(env.ZSXQ_GROUP_ID);
  const planned = (id: string, name: string): PlatformInfo => ({
    id,
    name,
    state: 'planned',
    detail: '工作台暂无内置采集器；可先用下方的 OpenCLI 补充通道，或自行扩展',
    steps: ['工作台目前没有内置这个平台的采集器', '想先看数据：按下方「OpenCLI（补充通道）」的步骤安装，用命令行读取你自己的账号数据', '想内置到工作台：参考 docs/ADD-A-PRODUCT-LINE.md 自行扩展，采集方式建议沿用 CDP'],
  });
  return [
    {
      id: 'xhs',
      name: '小红书',
      state: cdp && has(env.XHS_ACCOUNT_KEY) ? 'configured' : 'unconfigured',
      detail: '通过本机已登录 Chrome（CDP）读取创作服务平台数据；需要 WORKBENCH_CDP_URL 和 XHS_ACCOUNT_KEY',
      steps: [
        CDP_STEP,
        '在这个 Chrome 里打开 creator.xiaohongshu.com，确认已登录你的创作者账号；登录失效时重新登录即可',
        '在 backend/.env.local 设置 XHS_ACCOUNT_KEY（公开主页 ID，主页网址 /user/profile/ 后面那串）和 XHS_DISPLAY_NAME（账号名），重启后端',
        '回到这里点「验证并同步」。登录的是其他账号时同步会被拒绝（ACCOUNT_MISMATCH），需先切换到正确账号',
      ],
    },
    {
      id: 'wechat',
      name: '公众号',
      state: wechatCdp ? 'configured' : 'unconfigured',
      detail: '通过本机已登录 Chrome（CDP）读取文章阅读数据；设置 WECHAT_CDP_URL 或 WORKBENCH_CDP_URL',
      steps: [
        CDP_STEP,
        '在这个 Chrome 里打开 mp.weixin.qq.com，确认已登录公众号后台；登录失效时重新登录即可',
        '可选：设置 WECHAT_ARTICLES_MAX（最多读取的文章数，默认 200）和 WECHAT_ARTICLES_SINCE（从哪天开始读）',
        '重启后端，到「内容表现」页查看文章阅读数据；流量主结算收入在「收入变现」页',
      ],
    },
    {
      id: 'zsxq',
      name: '知识星球',
      state: zsxq ? 'configured' : 'unconfigured',
      detail: '通过 CDP 读取社群聚合数字；需要 WORKBENCH_CDP_URL 和 ZSXQ_GROUP_ID',
      steps: [
        CDP_STEP,
        '在这个 Chrome 里打开 wx.zsxq.com，确认已登录你的星球账号',
        '在 backend/.env.local 设置 ZSXQ_GROUP_ID（社群网址 /group/ 后面的纯数字）；可选 ZSXQ_INCOME_SINCE（收入从哪天开始读，默认 2023-01-01）',
        '重启后端，到「产品管理」和「收入变现」页查看社群数字与收入',
      ],
    },
    planned('bilibili', 'B 站'),
    planned('zhihu', '知乎'),
  ];
}

const OPENCLI_STEPS = [
  '安装：npm install -g @jackwener/opencli（需要 Node.js 20.18.1 以上；macOS 也可以用官方的 OpenCLIApp）',
  '在日常使用的 Chrome 里安装 OpenCLI 的 Browser Bridge 扩展，并登录你要读取的网站（安装方法见 OpenCLI 官方文档）',
  '运行 opencli doctor，确认命令行、扩展和浏览器连通；运行 opencli list 查看支持的站点和命令',
  '试一条只读命令，例如 opencli bilibili hot -f json；命令不在 PATH 里时，在 backend/.env.local 设置 OPENCLI_BIN=命令的完整路径',
  '注意：它通过扩展使用你日常 Chrome 的登录态，和上面独立资料目录的 CDP 采集 Chrome 是两套东西，只建议用来读你自己的账号',
];

/** 检测本机有没有 OpenCLI；只执行固定参数的 --version，不读取任何站点数据。 */
export function detectOpencli(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(env.OPENCLI_BIN?.trim() || 'opencli', ['--version'], { timeout: 3000, maxBuffer: 64 * 1024 }, (err, stdout) => {
      resolve(err ? null : stdout.trim().split('\n')[0].slice(0, 40) || 'unknown');
    });
  });
}

export async function integrationsInfo(
  deps: { workLog: WorkLogService },
  env: NodeJS.ProcessEnv = process.env,
  detect: (env: NodeJS.ProcessEnv) => Promise<string | null> = detectOpencli,
): Promise<IntegrationsInfo> {
  const version = env.WORKBENCH_DEMO_MODE === 'true' ? null : await detect(env);
  return {
    agents: {
      tokenConfigured: has(env.WORKBENCH_AGENT_TOKEN),
      lastWriteAt: deps.workLog.store.lastCreatedAt('agent'),
      clients: AGENT_CLIENTS,
    },
    platforms: platformsInfo(env),
    supplements: [
      {
        id: 'opencli',
        name: 'OpenCLI（补充通道）',
        state: version ? 'installed' : 'missing',
        version,
        detail: '把网站变成命令行的开源工具，内置大量站点适配器，适合读取工作台没有内置采集器的平台（B 站、知乎等）。它是补充，不替代上面的 CDP 采集；工作台目前只检测它是否可用，不会自动用它采集。',
        steps: OPENCLI_STEPS,
      },
    ],
  };
}

/** GET /api/integrations：设置页用的只读状态；不返回 token 或任何凭据。 */
export function registerIntegrationRoutes(app: Express, deps: { workLog: WorkLogService }): void {
  app.get('/api/integrations', async (_req, res) => {
    res.json(await integrationsInfo(deps));
  });
}
