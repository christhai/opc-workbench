# 飞书（Lark）连接器 —— 现状说明

飞书是一个**可选连接器**：默认关闭，设置页状态卡显示「可选：飞书（需 lark-cli 授权）」，没装 lark-cli 时就是灰色未连接状态，不是错误。

## 它今天能做什么（以代码为准）

通过本机的 `lark-cli`（可用 `LARK_CLI_BIN` 指定路径）做**只读**读取：

- **群聊消息**：`im +chat-list` 列出可见会话，按 allowlist / 「允许全部会话」过滤后拉取消息文本；P2P 私聊默认不读（设置页可开 `feishuP2pEnabled`）。
- **日历日程**：`calendar` 域读取日程条目，产出日程类候选项。
- 产出物是**标准化条目**（StandardizedItem）：消息经脱敏（`redactText`）+ 摘要截断后进入本地 SQLite，chat_id 等只留哈希指纹，不留可复原的明文标识。

可选的 **AI 分析**（设置页明确开启 + `DEEPSEEK_API_KEY`）会把脱敏后的片段发给 AI 服务，生成待办候选；原始聊天记录不上传。

## 授权步骤

```bash
lark-cli auth login --domain im,calendar,vc
```

授权后在设置页「待办连接器」里：

- 打开「飞书只读」；
- 可选：配置群聊 allowlist、开 P2P、开「允许全部可见会话」；
- bot 身份默认可见范围为 0 个会话——必须用上面的 user 授权才有数据。

## 已知限制（如实）

- **产出的待办候选目前没有页面展示。** 后端已存在本地待办管线（`/api/todos*`、`/api/productivity/*`、productivitySync / aiDayPlanner / completionReconciler 等服务和对应表）——这是**内部能力，暂无页面**：当前「待办」页展示的是 Notion 任务看板，飞书条目只进本地库。想把它接回界面的人，把这份管线当作现成后端，缺的是一层 UI。
- 消息读取是轮询式的，没有实时推送。
- 语音/视频会议（vc 域）只取元信息，不做内容读取。
