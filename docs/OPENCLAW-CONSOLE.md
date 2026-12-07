# OpenClaw 控制台（只读）

页面：`/#/openclaw`（O-09）。后端：`GET /api/openclaw/overview?days=14`，没有任何写接口。

## 数据来源
| 内容 | 来源 |
|---|---|
| 任务清单、调度、启停、上次运行 | `~/.openclaw/state/openclaw.sqlite` 的 `cron_jobs`（只读打开） |
| 运行历史、耗时、模型、tokens、失败原因 | 同库 `cron_run_logs` |
| 网关 / Chrome 9222 / 18800 | 本机 HTTP 探活 |
| 登录态 | `workspace/logs/login-check.json`（由 `check_logins.js` 生成） |
| 备份 | `<备份目录>/status.json` |
| 内存 / 负载 / 磁盘 | `vm_stat`、`sysctl`、`ps`、`os`、`statfs` |

## 安全边界
- 查询只选非敏感列；**不读** `payload_message`（提示词）、`job_json`、`state_json`、`summary`、`entry_json`（运行输出）。
- 不打开凭据库，不读取 `openclaw.json`。
- 错误信息经 `redactText` 脱敏（密钥、路径、链接）后再返回，最长 200 字。
- 数据库以 `readonly` + `query_only` 打开；`test/openclawConsole.test.ts` 验证了不泄露与不可写。
- 后端只监听 `127.0.0.1`，CORS 只允许本机 3456/5173/5180（用转发/代理端口访问会被拒绝，直接访问 `http://127.0.0.1:3456/#/openclaw`）。

## 配置
见 `backend/.env.example` 末尾的 `OPENCLAW_*` 变量，均有默认值。
