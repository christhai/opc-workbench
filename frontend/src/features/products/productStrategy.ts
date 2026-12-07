export type LineId = 'content' | 'xhs' | 'demo';

export interface LineMeta {
  id: LineId;
  name: string;
  short: string;
  blurb: string;
}

/**
 * Product lines — the single frontend registry (backend twin: backend/src/services/productLines.ts).
 * 要增加一条产品线，见 docs/ADD-A-PRODUCT-LINE.md。
 */
export const LINES: LineMeta[] = [
  { id: 'content', name: '公众号业务', short: '公众号业务', blurb: '写内容、发文章、运营私域社群；同时是其他产品线的主要流量来源' },
  { id: 'xhs', name: '小红书业务', short: '小红书业务', blurb: '小红书账号运营：笔记发布、涨粉、引流到公众号或产品' },
  { id: 'demo', name: '示例产品', short: '示例产品', blurb: '示例：演示如何挂接你自己的网站 / 订阅类产品，可改名或删除' },
];

// ---------------------------------------------------------------- traffic channels

export interface ChannelPlan {
  id: string;
  name: string;
  feeds: LineId[];
  note: string;
  match: RegExp;
  /** 手动发布：对应的自动发布任务有意停掉了，页面上不显示“全部禁用” */
  manual?: boolean;
}

/** Which channel is meant to feed which product line. */
export const CHANNELS: ChannelPlan[] = [
  { id: 'wechat', name: '公众号', feeds: ['content', 'demo'], note: '内容的主要出口，文末可以挂产品入口', match: /公众号/ },
  { id: 'community', name: '私域社群', feeds: ['content'], note: '付费社群 / 会员；承接公众号的深度读者', match: /社群|星球/ },
  { id: 'xhs', name: '小红书', feeds: ['xhs', 'content', 'demo'], note: '手动发布（自动发布容易触发风控）；笔记引流到公众号或产品', match: /小红书/, manual: true },
];

// ---------------------------------------------------------------- Notion board design (generic advice)

export const BOARD_DESIGN: Array<{ title: string; detail: string }> = [
  { title: '自动稿件不进任务看板', detail: '给看板视图加筛选 Catalog ≠ 文章输出，或把这批页面批量归档。稿件的管理放在内容管理库，任务看板只放“要你或 agent 去做的事”。' },
  { title: '用 Catalog 区分产品线', detail: 'Catalog 单选属性取值与产品线一一对应（如 公众号业务 / 小红书业务 / 示例产品），本页和看板视图都按它统计。' },
  { title: '必填三项：Priority、Due date、Sprint', detail: 'Priority 用 P0/P1/P2；Sprint 按周；在办任务必须有截止日期。没有优先级和截止日期的看板回答不了“今天先做什么”。' },
  { title: '限制在办数量', detail: 'Doing 同时不超过 5 个（建议每条产品线最多 2 个）。长期没动的任务要么推进、要么退回 TO DO。' },
  { title: '给 OKR 绑定产品和可量化的关键结果', detail: '每个 OKR 绑定一个产品线，并写成数字（如“公众号粉丝 ≥ N”“产品注册用户 ≥ N”）。只写标题的 OKR 无法判断是否完成。' },
  { title: '明确 Review 的含义', detail: 'Review = 等你验收/审核。超过 7 天未处理要提醒，否则就成了新的积压区。' },
  { title: '三个固定视图', detail: '① 本周焦点：Priority=P0 且 Sprint=本周；② 按 Catalog 的看板；③ 积压与过期：超过 14 天未更新的 Doing/TO DO。' },
];

export interface Phase {
  title: string;
  when: string;
  items: Array<{ text: string; line: LineId | 'all' }>;
}

export const ROADMAP: Phase[] = [
  {
    title: '先跑通一条主线',
    when: '第 1–2 周',
    items: [
      { text: '内容：保持公众号固定更新节奏；每篇文末统一挂同一个产品/社群入口', line: 'content' },
      { text: '小红书：每周固定发几条笔记，跑通“笔记 → 主页 → 公众号”的引流链路', line: 'xhs' },
      { text: '任务看板：把 Doing 压到 5 个以内，补齐 Priority 和 Due date', line: 'all' },
    ],
  },
  {
    title: '把内容和变现路径打通',
    when: '第 3–4 周',
    items: [
      { text: '内容：接入公众号/社群后台数据，开始按“每小时新增用户”比较内容', line: 'content' },
      { text: '示例产品：替换成你自己的产品；把“访问 → 注册 → 付费”的关键步骤补完整', line: 'demo' },
      { text: '小红书：复盘表现最好的笔记类型，固定成一个可重复的栏目', line: 'xhs' },
    ],
  },
  {
    title: '扩量',
    when: '第 5 周起',
    items: [
      { text: '内容：把表现最好的主题拆成更多渠道版本（小红书、知乎、视频等）', line: 'content' },
      { text: '产品：按漏斗数据优化转化率，而不是只做新功能', line: 'demo' },
      { text: '每周看周报：比较各线投入小时与指标变化，再调整每周时间计划', line: 'all' },
    ],
  },
];
