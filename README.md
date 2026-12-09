# OPC 一人公司 v0.1

**OPC · One-Person Company** — 本地优先的「一人公司」经营工作台：以 Notion 为主要数据源，把任务看板、产品线经营、内容流水线、每周时间计划、经营决策和复盘汇总到一个像素风界面。

> v0.1 是单用户、本机运行的版本。后端只监听 `127.0.0.1`，数据全部存在本机 SQLite，没有远程登录系统，请勿暴露到公网。

## 截图

| 经营驾驶舱 | 产品管理 | 产品详情 | OPC 经营规划 |
|---|---|---|---|
| ![home](docs/screenshots/home.png) | ![products](docs/screenshots/products.png) | ![product](docs/screenshots/product.png) | ![ceo](docs/screenshots/ceo.png) |

（演示模式截图，全部为虚构数据。）

## 功能地图

| 页面 | 能力 | 外部依赖 |
|---|---|---|
| 经营驾驶舱 | 本地时间、关键指标、今日聚焦、快速开始指引 | 均可选 |
| OPC 经营规划 | Notion 决策库、OKR、营销实验、要点纪要 | Notion |
| 待办 | Notion 任务看板、今日聚焦 | Notion |
| 每日打卡 | 本地打卡 + 工时记录 | — |
| 产品管理 | 三条产品线（公众号业务 / 小红书业务 / 示例产品）的经营指标、站点健康与行动建议 | 采集可选 |
| 各产品页 | 每周时间计划、流量/会员/收入指标、项目卡、Notion 任务统计 | — |
| 收入变现 | 知识星球付费社群与公众号流量主的月度收入、同比环比、构成（只读聚合金额） | Chrome 会话（CDP）|
| 内容流水线 / 内容表现 | Notion 内容看板 + 公众号文章阅读数据 | Notion / Chrome 会话可选 |
| 周报与复盘 | 每周经营复盘与趋势快照 | — |
| 设置 | 连接器、插件、隐私与工作时段 | — |

## 30 秒体验（演示模式）

要求：macOS 14+，Node.js 24，npm。

```bash
./Install.command
./Start.command
```

没有 `backend/.env.local` 时 `Start.command` 直接进入**演示模式**：每个页面展示虚构的示例公司数据，不访问任何外部服务；侧边栏底部有「演示数据」徽标。启动后访问 [http://127.0.0.1:3456](http://127.0.0.1:3456)。

## 接入你自己的数据

```bash
cp backend/.env.example backend/.env.local
chmod 600 backend/.env.local
# 编辑填入：
#   NOTION_API_KEY=<integration token>
#   NOTION_TASK_DATA_SOURCE_ID=<任务库 data source id>
#   NOTION_DATA_SOURCE_ID=<内容库 data source id>
# 重启 Start.command
```

任务库需要哪些属性（字段名/类型/选项）见 [docs/NOTION-TEMPLATE.md](docs/NOTION-TEMPLATE.md)——照表建库即可。未配置时每个页面显示「未配置 / 尚未连接」的灰色引导卡，不会报错刷屏。

产品线与 Notion 的对应关系默认是：`公众号业务`→公众号业务、`小红书业务`→小红书业务、`示例产品`→示例产品；自定义用 `NOTION_CATALOG_MAP='{"我的博客":"demo"}'`。想加一条产品线：[docs/ADD-A-PRODUCT-LINE.md](docs/ADD-A-PRODUCT-LINE.md)。

## 插件（默认全关）

```bash
WORKBENCH_PLUGINS=openclaw,workbuddy,claude-code   # backend/.env.local，只写你用的
```

- `openclaw`：本机 OpenClaw 自动化平台的只读控制台（任务、技能、登录态）。未启用时入口、路由都不存在；启用方式与自定义插件见 [docs/PLUGINS.md](docs/PLUGINS.md)。
- `workbuddy`：本机 WorkBuddy 的自动化任务（只读，不读提示词）。
- `claude-code`：本机 Claude Code 定时任务的名称清单（只读）。
- 启用的助手会合并显示在侧边栏的「自动化」页，按标签页切换；设置页「插件」卡片可查看各插件启用状态（只读）。

## 可选连接器

- **飞书**：本机 `lark-cli` 授权后只读群聊/日程，产出的候选条目进入本地待办管线（内部能力，暂无页面，详见 [docs/FEISHU.md](docs/FEISHU.md)）。
- **小红书 / 公众号 / 知识星球**：统一通过一个本机已登录的 Chrome（CDP）只读采集，配置方法见 [docs/CHROME-CDP.md](docs/CHROME-CDP.md)；小红书读的是创作服务平台（creator.xiaohongshu.com），账号不匹配时拒绝写入；不配置时不采集、不开 Chrome。
- **OpenCLI（补充）**：内置大量站点适配器，可用来读 B 站、知乎等工作台暂无内置采集器的平台。它不替代 CDP，工作台目前只在设置页检测它是否可用并给出连接步骤。

所有采集器默认关闭；未配置时不会打开 Chrome 或访问任何会话。

> **使用提醒：** 通过 CDP 访问各平台后台属于自动化访问，可能受到平台规则或风控的限制，例如要求重新登录、出现验证码、限制访问，严重时可能影响账号。请只用于自己的账号，保持低频、只读；是否使用、使用后果由你自行判断并承担。不想承担这类风险时，不要配置 `WORKBENCH_CDP_URL`，其余功能不受影响。详见 [docs/CHROME-CDP.md](docs/CHROME-CDP.md)。

## 常见问题

- **数据存哪？** 全部在本机 `backend/data/` 的 SQLite 里，不上云；删掉它即清空。
- **支持哪些系统？** 完整功能 macOS；Linux 仅核心逻辑可跑。
- **能把 OpenClaw 彻底关掉吗？** 默认就是关的（插件机制）。
- **代办类数据会给 AI 上传吗？** 只有你在设置页明确开启 AI 分析后，脱敏片段才发给 DeepSeek。

## 诊断

```bash
./scripts/doctor.sh
```

诊断只报告依赖和配置的“存在/不存在”，不会回显 token、聊天或财务数据。

## 开发

```bash
cd backend && npm ci && npm run dev
# 另开终端
cd frontend && npm ci && npm run dev
```

测试与构建：

```bash
cd backend && npm test
cd ../frontend && npm test && npm run build
```

## 已知限制

- v0.1 没有远程访问、多人协作或云部署安全模型。
- 飞书的可读范围受登录态、CLI 版本和平台权限影响；各平台采集依赖其网页后台的结构，平台改版后可能需要更新。
- 通过 CDP 的平台采集可能受平台规则或风控限制，不保证长期可用，也不保证不影响账号（见上方「使用提醒」）。
- AI 规划结果仍需要用户复核。
- 停止服务后删除 `backend/data` 可清空本地运行数据。

## 文档

- [变更记录](CHANGELOG.md)
- [设计规范](DESIGN.md)
- [Notion 模板](docs/NOTION-TEMPLATE.md)
- [新增产品线](docs/ADD-A-PRODUCT-LINE.md)
- [插件机制](docs/PLUGINS.md)
- [飞书连接器现状](docs/FEISHU.md)
- [采集用 Chrome（CDP）配置](docs/CHROME-CDP.md)
- [OpenClaw 控制台](docs/OPENCLAW-CONSOLE.md)
- [Agent 接口（OpenClaw / Claude Code 等）](docs/AGENT-API.md)
- [第三方许可](THIRD_PARTY_NOTICES.md)

## License

代码以 [Business Source License 1.1](LICENSE) 发布（源码可见）：个人使用和自己业务的内部使用免费；不得把它或基于它的服务/模板/安装配置服务卖给第三方，需要商业授权请联系作者。2030-12-01 起自动转为 Apache-2.0。字体、图标等第三方资源沿用其各自许可证。
