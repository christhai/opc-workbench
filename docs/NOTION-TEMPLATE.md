# Notion 模板 —— 任务库

工作台以 Notion 为主要数据源。照着下面建库即可接入；字段名和类型必须一致（读取代码按名字取）。

在 `backend/.env.local` 里至少配置：

```bash
NOTION_API_KEY=<你的 integration token>
NOTION_TASK_DATA_SOURCE_ID=<任务库 data source id>
NOTION_DATA_SOURCE_ID=<内容库 data source id>   # 内容流水线用，见文末
```

## 任务库（NOTION_TASK_DATA_SOURCE_ID）需要的属性

| 属性名 | Notion 类型 | 用途 | 可选项/说明 |
|---|---|---|---|
| `Name` | Title | 任务名 | `【OKR…】` 前缀或 Type=Epic 的行会被识别为 OKR/Epic |
| `Status` | Status 或 Select | 状态 | 在办看板识别 `TO DO` / `Grooming` / `Doing` / `Review`；`Done` 计入近 30 天完成；`Archived` 隐藏 |
| `Priority` | Select | 优先级 | 任意值；空值计入「缺优先级」卫生分 |
| `Due date` | Date | 截止日期 | 空值计入「缺截止日期」卫生分；逾期任务进首页聚焦 |
| `Type` | Select | 条目类型 | `Epic` 识别为大目标行；其他任意 |
| `Catalog` | Select | 产品线归类 | 默认映射：`公众号业务`→content、`小红书业务`→xhs、`示例产品`→demo、`文章输出`→自动草稿（不算真实任务）。其他值进「未归类」，不会丢。可用 `NOTION_CATALOG_MAP='{"我的博客":"demo"}'` 扩展 |
| `Sub-Catalog` | Select | 工作类型 | 9 个固定类别：`产品研发`、`内容运营`、`Growth流量增长`、`AI自动化`、`平台运维`、`商业化变现`、`客户咨询服务`、`经营管理`、`学习研究`（和工时记录、工作内容分布共用一组名字） |
| `Tag` | Multi-select | 标签 | 任意 |
| `Sprint` | Multi-select | 迭代/周次 | 任意值；空值计入「未排期」卫生分 |
| `Epic` | Relation | 归属 Epic | 任意；只判断是否非空 |
| `Assign`、`Attachments` 等 | — | — | 不读取，也不会上报 |

## 内容库（NOTION_DATA_SOURCE_ID，内容流水线用）需要的属性

| 属性名 | 类型 | 说明 |
|---|---|---|
| `Title` | Title | 稿件标题 |
| `Status` | Status/Select | 稿件状态（草稿/发布等，任意值，按列展示） |
| `Category` | Select | 选题来源类别；和内容表现的来源归属对应，默认认识 `选题雷达`、`每周精选`，可用 `CONTENT_SOURCES` 自定义 |
| `Tags` | Multi-select | 任意 |
| `Publish Date` | Date | 发布日期 |
| `Link` | URL | 发布后的文章链接 |
| `SEO Score` | Number | 可选 |

## 经营中枢（OPC 经营规划页用）

复制 `backend/data/ceo-hub.example.json` → `backend/data/ceo-hub.json`，填入页面「一人公司·决策」下四个子库的 data source id：决策库、目标与 OKR、要点纪要、营销实验。不配置时该页显示「未配置」空状态。

要点纪要库的可选项见 `backend/src/services/ceoHub.ts`：`决定 / 洞察 / 待办 / 风险 / 想法 / 引用`（类型）、`新 / 已处理 / 归档`（状态）。
