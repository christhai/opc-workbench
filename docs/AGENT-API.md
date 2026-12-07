# Agent 接口

任何跑在本机的 AI agent（OpenClaw、Claude Code、其他）都可以通过这组 HTTP 接口回写工时、读取汇总。它属于核心能力，不依赖插件。

## 安全边界

- 后端只监听 `127.0.0.1`，agent 必须和工作台在同一台机器上。
- 必须设置 `WORKBENCH_AGENT_TOKEN`，否则接口返回 `503 AGENT_API_DISABLED`。
- 带 `Origin` 头的请求（浏览器）一律拒绝（403），即使 token 正确。
- 限流：每 5 分钟 120 次。
- 接口只能记录/撤销工时、勾选打卡、读汇总和报告，读不到 Notion 密钥或其他数据。
- 撤销只能撤销通过本接口写入的条目（`source=agent`）。

## 配置

```bash
# backend/.env.local
WORKBENCH_AGENT_TOKEN=$(openssl rand -hex 24)   # 把生成的值填进去
```

在 agent 所在的 shell 里导出同一个值，不要写进项目文件：

```bash
export OPC_TOKEN=<同一个 token>      # 例如放进 ~/.zshrc
export OPC_URL=http://127.0.0.1:3456
```

所有请求都带 `Authorization: Bearer $OPC_TOKEN`。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/agent/options` | 合法的 `line`、`type`、打卡项和工时规则。写入前先读一次 |
| GET | `/api/agent/summary?date=YYYY-MM-DD` | 当天条目、本周工时（按产品线）、打卡进度 |
| POST | `/api/agent/worklog` | 记录一条工时 |
| DELETE | `/api/agent/worklog/:id` | 撤销一条由 agent 写入的记录 |
| POST | `/api/agent/checkin` | 勾选/取消打卡项：`{"itemId":"...","checked":true}` |
| GET | `/api/agent/report?type=weekly` | 报告（需后端启用报告功能，否则 503） |

### POST /api/agent/worklog

| 字段 | 必填 | 说明 |
|---|---|---|
| `line` | 是 | 产品线 id：`content` `xhs` `demo` `infra` `agent` `other` |
| `type` | 是 | 工作类型，取自 `options.types` |
| `hours` | 是 | 0.25 到 16，按 0.25 取整。没有明确时长就问用户，不要猜 |
| `note` | 否 | 做了什么，最长 160 字 |
| `outcome` | 否 | 产出，最长 160 字 |
| `date` | 否 | `YYYY-MM-DD`，默认今天，不能是未来 |
| `idempotencyKey` | 否 | 幂等键；相同键或 2 分钟内完全相同的记录不会重复写入（返回 `duplicate: true`） |

示例：

```bash
curl -s -X POST "$OPC_URL/api/agent/worklog" \
  -H "Authorization: Bearer $OPC_TOKEN" -H "Content-Type: application/json" \
  -d '{"line":"agent","type":"产品研发","hours":0.5,"note":"接入 agent 接口","idempotencyKey":"demo-1"}'
```

响应包含 `entry.id`，撤销时使用：

```bash
curl -s -X DELETE "$OPC_URL/api/agent/worklog/<id>" -H "Authorization: Bearer $OPC_TOKEN"
```

### 常见错误

| 状态 | code | 含义 |
|---|---|---|
| 401 | `UNAUTHORIZED` | token 不对 |
| 403 | `BROWSER_NOT_ALLOWED` | 请求带了 Origin |
| 403 | `NOT_AGENT_ENTRY` | 试图撤销非 agent 写入的记录 |
| 400 | `BAD_LINE` / `BAD_TYPE` / `BAD_HOURS` / `BAD_DATE` | 参数不合法 |
| 429 | `RATE_LIMITED` | 请求过多 |
| 503 | `AGENT_API_DISABLED` | 未配置 token |

## 接入 Claude Code

Claude Code 能执行 `curl`，所以按上面的接口说明让它调用即可（先读 `options`，没有明确时长就先问用户，写入时带 `idempotencyKey`）。现成的 `opc-worklog` 技能包含在[付费包](../README.md#免费版与付费包)里。

如果 Claude Code 开启了 Bash 沙箱，访问 `127.0.0.1` 会被代理拒绝（`curl` 退出码 7）。在用户级 `~/.claude/settings.json` 里只放行这一个地址：

```json
{ "sandbox": { "network": { "allowedDomains": ["127.0.0.1:3456"] } } }
```

仓库里的 `.claude/settings.json` 不能放开这项，必须写在用户级设置里。

## 接入 OpenClaw

在 OpenClaw 的自动化任务或技能提示词里加入同样的约定，让它在任务结束时执行：

```bash
curl -s -X POST "http://127.0.0.1:3456/api/agent/worklog" \
  -H "Authorization: Bearer $OPC_TOKEN" -H "Content-Type: application/json" \
  -d '{"line":"infra","type":"AI自动化","hours":0.25,"note":"<任务名> 已运行","idempotencyKey":"<任务名>-<日期>"}'
```

用 `idempotencyKey`（任务名加日期）可以避免定时任务重试时重复记账。token 通过 OpenClaw 的环境变量注入，不要写在提示词里。

## 接入 WorkBuddy

WorkBuddy 是桌面 agent，兼容 OpenClaw Skills，也能挂 MCP 和做定时自动化，所以不需要改工作台代码，按上面的接口说明接入即可：

1. 在技能页上传（或让 WorkBuddy 按接口说明生成）一个调用 `/api/agent/worklog` 的技能；内容与 Claude Code 的技能一致。
2. `OPC_TOKEN` 要让 WorkBuddy 的进程读得到。从 Dock 或 Launchpad 启动的 App 不会继承 `~/.zshrc`，请在 WorkBuddy 的环境变量或技能配置里设置，或用 `launchctl setenv OPC_TOKEN <token>` 后重启 App。
3. WorkBuddy 有自己的文件和网络权限规则；如果访问 `127.0.0.1:3456` 被拒，在它的权限设置里放行这一个地址。
4. 定时任务（如每天收工时汇总）可以在「自动化」里配置，让它先读 `summary`，再按用户确认的时长写入。
5. 云端沙箱模式的任务访问不到你本机的 `127.0.0.1`，只能用本地模式。

## 其他 agent

只要能在本机发 HTTP 请求并带 Bearer token，就能用同样的方式接入，不需要专门适配。
