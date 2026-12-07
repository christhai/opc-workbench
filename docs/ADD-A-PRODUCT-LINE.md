# 新增一条产品线（3–5 步）

所有页面、看板、工时分桶都从两个注册表推导，没有别的硬编码清单（`navConfig.test.tsx` 会校验 LINES ⇄ 导航子项 ⇄ 后端 id 保持一致）。

## 步骤

1. **后端注册表** `backend/src/services/productLines.ts`
   - `PRODUCT_LINES` 数组加一项 `{ id: 'newline', name: '新业务', short: '新业务', blurb: '…' }`。
   - `DEFAULT_CATALOG_MAP` 里给 Notion Catalog 值加映射（如 `新业务: 'newline'`）；或者用 env `NOTION_CATALOG_MAP` 覆盖，不改代码。
   - 需要新的工时线标签时确认 `WORK_LINE_LABEL` 已自动包含（它按 LINE_IDS 生成）。

2. **前端注册表** `frontend/src/features/products/productStrategy.ts`
   - `LINES` 数组加同 id 的一项（`LineId` union 会自动带上）。
   - `CHANNELS` 里把会给它导流的渠道 `feeds` 加上 `newline`；`ROADMAP` / `BOARD_DESIGN` 的文案如需要也补一条。

3. **指标**（可选）`backend/src/services/businessMetrics.ts` 的 `METRICS`：给新线加 `line: 'newline'` 的指标项（`manual` 手动录入，或 `auto:xxx` 自动采集并写对应 collector）。

4. **每周时间计划默认值** `backend/src/services/weeklyPlanStore.ts` 的 `DEFAULT_PLAN` 加 `newline: <小时>`。

5. **示例项目卡**（可选）`backend/data/projects.json`（从 `projects.example.json` 复制）给新线挂一个 `product: 'newline'` 的项目；产品页的 Notion 任务统计按 Catalog 自动归类，无需额外配置。

## 校验

```bash
cd backend && npx tsc --noEmit && npm test
cd ../frontend && npx tsc --noEmit && npm test && npm run build
```

导航子项、产品页路由、周报分桶、工时下拉、Notion 归类会自动出现新线；数据库里的旧数据不受影响（未知 line id 读作 `demo`）。
