# 插件机制

OPC 一个公司的可选集成都做成「插件」：默认全部关闭，启用后才注册接口和页面，未启用时不会去碰它依赖的本地服务。

## 现有插件

| id | 名称 | 提供内容 | 依赖 |
|---|---|---|---|
| `openclaw` | OpenClaw 自动化 | 「自动化」页的 OpenClaw 标签：自动化任务、技能库、运行状态的只读控制台 | 本机安装的 OpenClaw（`~/.openclaw`） |
| `workbuddy` | WorkBuddy 自动化 | 「自动化」页的 WorkBuddy 标签：任务名称、调度、模型、技能、近 14 天运行情况（只读，不读提示词） | 本机安装的 WorkBuddy（默认读 `~/.workbuddy-ai/workbuddy.db`，可用 `WORKBUDDY_HOME` / `WORKBUDDY_DB_PATH` 改） |
| `claude-code` | Claude Code 定时任务 | 「自动化」页的 Claude Code 标签：列出 Desktop 定时任务的名称和描述（只读，不读提示词） | 本机 `~/.claude/scheduled-tasks/`（或 `CLAUDE_CONFIG_DIR`）；调度和运行记录不在本机文件里，所以不显示 |

只要启用了其中任何一个，侧边栏就出现一个「自动化」入口（`/automation`），页内按启用的助手分标签页；一个都没启用则入口和路由都不存在。旧地址 `/openclaw` 仍然可用。

## 启用方法

在 `backend/.env.local` 里设置（逗号分隔可开多个），重启后端：

```bash
WORKBENCH_PLUGINS=openclaw,workbuddy,claude-code   # 只写你用的
```

不启用的助手，对应的接口（如 `/api/openclaw*`、`/api/workbuddy*`）返回 404。设置页的「插件」卡片可以看到每个插件的启用状态（只读，不提供界面开关）。

演示模式（`WORKBENCH_DEMO_MODE=true`）下插件也可以开启——此时它展示虚构数据，不读取真实的 OpenClaw 安装。

## 通用 Agent 接口不属于插件

`/api/agent/*`（work log 写入、任务读取等给 AI 助手用的令牌接口）是核心能力，始终存在，和 OpenClaw 插件无关——任何 AI agent 都能用 `WORKBENCH_AGENT_TOKEN` 调用。

## 自己写一个插件

后端 `backend/src/plugins/index.ts` 的 `PLUGINS` 数组里加一项 manifest：

```ts
{
  id: 'myplugin',
  name: '我的插件',
  description: '一句话说明它读什么',
  register(app, deps) {
    // app.get('/api/myplugin/...', handler)
    return { /* 可选：暴露给 core 的句柄 */ };
  },
}
```

- `register` 只在插件被 `WORKBENCH_PLUGINS` 启用时调用；在这里注册所有路由。
- 演示模式必须短路：检查 `process.env.WORKBENCH_DEMO_MODE === 'true'`，返回虚构数据，不要访问真实外部服务。
- 需要被 core 页面读取的句柄从 `register` 返回，core 用「插件未启用时为空」的方式消费（参考 `plugins.openclaw` 的可选用法）。

前端在 `frontend/src/plugins/index.tsx` 注册同名 manifest（id / 导航项 / 懒加载页面组件）；导航组会按启用的插件动态生成，未启用时不占编号。

写完一个插件后：跑 `bash scripts/check-personal-data.sh` 确认没有带入个人标识，再在 README 的插件表格里登记。
