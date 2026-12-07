import type { NotionPageLite } from './notionPipeline';
import type { TaskLite, SiteHealth, RepoState, SiteConfig } from './productPortfolio';
import type { CeoOverview } from './ceoHub';
import type { IncomeRow } from './incomeReport';
import type { WechatArticle } from './contentPerformance';
import { WORK_TYPES, type WorkInput, type WorkLine, type WorkType } from './workLog';

/**
 * 演示模式（WORKBENCH_DEMO_MODE=true）用的虚构数据。
 * 一律不碰 Notion / Chrome / OpenClaw / 飞书 / 真实网站——所有“外部数据”都长在这里。
 * 全部是虚构内容（示例公司），不包含任何真实用户数据。
 */

export function demoMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WORKBENCH_DEMO_MODE === 'true';
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const day = (offset: number, now: number) => new Date(now - offset * DAY).toISOString().slice(0, 10);

// ---------------------------------------------------------------- Notion 任务看板

let taskSeq = 0;
function task(over: Partial<TaskLite> & { name: string; catalog: string }, now: number): TaskLite {
  taskSeq += 1;
  return {
    id: `demo-task-${taskSeq}`,
    url: 'https://example.notion.site/demo',
    status: 'To Do',
    type: 'Task',
    priority: 'P1',
    subCatalog: '内容运营',
    tags: ['示例'],
    sprints: ['本周'],
    hasDue: false,
    due: null,
    hasEpic: false,
    createdAt: iso(now - 10 * DAY),
    editedAt: iso(now - DAY),
    ...over,
  };
}

export function demoTasks(now = Date.now()): TaskLite[] {
  return [
    task({ name: '写一篇「一人公司时间管理」长文', catalog: '公众号业务', status: 'Doing', priority: 'P0', hasDue: true, due: day(0, now), editedAt: iso(now - 2 * 3_600_000) }, now),
    task({ name: '整理本周公众号数据并更新指标', catalog: '公众号业务', status: 'Doing', hasDue: true, due: day(1, now) }, now),
    task({ name: '给示例产品写落地页文案', catalog: '示例产品', status: 'Doing', priority: 'P1', hasDue: true, due: iso(now + 2 * DAY) }, now),
    task({ name: '录一条小红书视频笔记', catalog: '小红书业务', status: 'To Do', priority: 'P1', hasDue: true, due: iso(now + DAY) }, now),
    task({ name: '小红书：复盘上月涨粉最多的 3 篇', catalog: '小红书业务', status: 'To Do' }, now),
    task({ name: '公众号：设置自动回复关键词', catalog: '公众号业务', status: 'To Do', priority: 'P2' }, now),
    task({ name: '示例产品：接入访问统计', catalog: '示例产品', status: 'Review', hasDue: true, due: day(-2, now) }, now),
    task({ name: '写下周的公众号选题清单', catalog: '公众号业务', status: 'Review', editedAt: iso(now - 5 * DAY) }, now),
    task({ name: '自动化：检查每周备份脚本', catalog: '自动化', status: 'To Do', priority: 'P2' }, now),
    task({ name: '一篇已完成的文章（示例）', catalog: '公众号业务', status: 'Done', editedAt: iso(now - 6 * DAY) }, now),
    task({ name: '小红书账号简介改版（示例）', catalog: '小红书业务', status: 'Done', editedAt: iso(now - 20 * DAY) }, now),
    task({ name: '自动生成的稿件页', catalog: '文章输出', status: 'To Do', subCatalog: '自动稿件' }, now),
  ];
}

// ---------------------------------------------------------------- Notion 内容流水线

let pageSeq = 0;
function page(over: Partial<NotionPageLite> & { title: string; status: string }, now: number): NotionPageLite {
  pageSeq += 1;
  return {
    id: `demo-page-${pageSeq}`,
    url: 'https://example.notion.site/demo-content',
    category: '教程',
    tags: ['示例'],
    createdAt: iso(now - 14 * DAY),
    editedAt: iso(now - DAY),
    publishDate: null,
    link: null,
    seoScore: null,
    ...over,
  };
}

export function demoPipelinePages(now = Date.now()): NotionPageLite[] {
  const out: NotionPageLite[] = [];
  const mk = (i: number, status: string, ageDays: number, category = '教程') =>
    page({ title: `示例稿：${['一人公司的工具栈', '用 Notion 管理一切', '自动化发布笔记', '复盘方法', '选题从哪来'][i % 5]}（${i}）`, status, category, createdAt: iso(now - ageDays * DAY), editedAt: iso(now - Math.min(ageDays, 4) * DAY) }, now);
  for (let i = 0; i < 18; i += 1) out.push(mk(i, 'Draft', 2 + (i % 20)));
  for (let i = 0; i < 4; i += 1) out.push(mk(20 + i, 'Idea', 1 + i));
  for (let i = 0; i < 3; i += 1) out.push(mk(30 + i, 'In Review', 1));
  for (let i = 0; i < 8; i += 1) out.push(page({
    title: `示例已发布：${['工具清单 2026', '一人公司第 30 天', '内容流水线搭建', '自动化踩坑记'][i % 4]}（${i}）`,
    status: 'Published', category: '教程',
    createdAt: iso(now - (5 + i * 4) * DAY), editedAt: iso(now - (5 + i * 4) * DAY),
    publishDate: day(3 + i * 4, now), link: 'https://example.com/article', seoScore: 7.5,
  }, now));
  return out;
}

// ---------------------------------------------------------------- 产品组合（站点 + 仓库的健康检查）

export function demoPortfolioSites(sites: SiteConfig[]): SiteHealth[] {
  if (sites.length === 0) {
    sites = [{ id: 'demo-site', name: '示例站点', url: 'https://demo.example.com', product: 'demo', repoPath: '/tmp/demo-site' }];
  }
  return sites.map((s, i) => ({
    id: s.id, name: s.name, url: s.url, product: s.product,
    reachable: true, status: 200, ms: 120 + i * 40,
    title: `${s.name}（演示）`, hasDescription: true, hasCanonical: true,
    bodyTextChars: 4200, prerendered: true, robotsOk: true, sitemapUrls: 18,
  }));
}

export function demoPortfolioRepos(sites: SiteConfig[], now = Date.now()): RepoState[] {
  if (sites.length === 0) sites = [{ id: 'demo-site', name: '示例站点', url: 'https://demo.example.com', product: 'demo', repoPath: '/tmp/demo-site' }];
  return sites.map((s) => ({
    siteId: s.id, name: s.name, exists: true, branch: 'main',
    lastCommitDate: day(1, now), lastCommitSubject: '更新示例内容（演示）',
    commits7d: 3, commits30d: 14, unpushed: 0, dirtyFiles: 0, localSitemapUrls: 18,
  }));
}

// ---------------------------------------------------------------- OPC 经营规划（决策 / OKR / 实验 / 笔记）

export function demoCeoOverview(now: Date = new Date()): CeoOverview {
  const ms = now.getTime();
  const ok = <T,>(items: T[]) => ({ ok: true, error: null, items });
  return {
    generatedAt: now.toISOString(),
    configured: true,
    hubUrl: 'https://example.notion.site/ceo-hub',
    decisions: ok([
      { id: 'd1', url: null, title: '示例决策：公众号只做长文，每周两篇', status: '已决定', type: '战略', decisionDate: day(6, ms), reviewDate: day(-24, ms), confidence: '高', outcome: null, review: 'ok' as const, daysToReview: 24, idleDays: 6 },
      { id: 'd2', url: null, title: '示例决策：小红书笔记引流到公众号', status: '验证中', type: '渠道', decisionDate: day(12, ms), reviewDate: null, confidence: '中', outcome: '粉丝转化符合预期（演示）', review: 'ok' as const, daysToReview: null, idleDays: 4 },
      { id: 'd3', url: null, title: '示例决策：示例产品先手动交付再产品化', status: '已决定', type: '产品', decisionDate: day(30, ms), reviewDate: day(0, ms), confidence: '高', outcome: null, review: 'overdue' as const, daysToReview: 0, idleDays: 12 },
    ]),
    okrs: ok([
      { id: 'o1', url: null, name: '示例 OKR：公众号粉丝达到 10,000', level: 'Objective', period: '本季度', line: '公众号业务', metric: '公众号粉丝数', start: 8500, target: 10000, current: 9200, progress: 0.47, status: '进行中', parent: null, isExample: true },
      { id: 'o2', url: null, name: '示例 OKR：小红书粉丝达到 2,000', level: 'Objective', period: '本季度', line: '小红书业务', metric: '小红书粉丝数', start: 1200, target: 2000, current: 1480, progress: 0.35, status: '进行中', parent: null, isExample: true },
      { id: 'o3', url: null, name: '示例 OKR：示例产品月收入 ¥5,000', level: 'Objective', period: '本季度', line: '示例产品', metric: '月收入', start: 800, target: 5000, current: 1500, progress: 0.17, status: '进行中', parent: null, isExample: true },
    ]),
    experiments: ok([
      { id: 'e1', url: null, title: '示例实验：小红书封面用大字标题', channel: '小红书', line: '小红书业务', status: '进行中', start: day(9, ms), end: day(-5, ms), metric: '笔记点击率', baseline: 4.1, target: 6, result: null, conclusion: null, overdue: false },
      { id: 'e2', url: null, title: '示例实验：公众号文末加社群入口', channel: '公众号', line: '公众号业务', status: '已结束', start: day(40, ms), end: day(12, ms), metric: '社群转化率', baseline: 2.0, target: 4, result: 4.6, conclusion: '有效，保留（演示）', overdue: false },
    ]),
    notes: ok([
      { id: 'n1', url: null, text: '示例想法：把周报自动生成发给未来的自己', type: '想法', source: '手动', date: day(2, ms), status: null, tags: ['自动化'] },
      { id: 'n2', url: null, text: '示例洞察：长文比短文的社群转化高约 2 倍', type: '洞察', source: '手动', date: day(8, ms), status: null, tags: ['内容'] },
    ]),
    totals: { decisionsOpen: 3, reviewDue: 1, staleDiscussions: 0, okrObjectives: 3, experimentsRunning: 1, newNotes: 2 },
  };
}

// ---------------------------------------------------------------- 经营收入（私域社群 + 公众号，虚构流水）

export function demoIncomeRows(now = Date.now()): IncomeRow[] {
  const rows: IncomeRow[] = [];
  // 社群：近 90 天每隔几天一条会员/续费记录
  for (let i = 90; i >= 0; i -= 1) {
    const d = day(i, now);
    if (i % 4 === 0) rows.push({ source: 'zsxq', period: d, kind: 'membership', amountFen: 14900 });
    if (i % 9 === 0) rows.push({ source: 'zsxq', period: d, kind: 'renewal', amountFen: 11900 });
    if (i % 13 === 0) rows.push({ source: 'zsxq', period: d, kind: 'reward', amountFen: 666 });
  }
  // 公众号：每半月一条流量主结算
  for (let i = 88; i >= 0; i -= 15) {
    rows.push({ source: 'wechat', period: day(i, now), kind: 'ads', amountFen: 4200 + (i % 7) * 500 });
  }
  return rows;
}

// ---------------------------------------------------------------- 公众号文章表现

export function demoWechatArticles(now = Date.now()): WechatArticle[] {
  const mk = (id: number, title: string, publishOffset: number, base: number): WechatArticle => ({
    msgId: 8000 + id,
    itemIdx: 1,
    title,
    publishDate: day(publishOffset, now),
    readUv: base,
    daily: Array.from({ length: 14 }, (_, i) => Math.max(0, Math.round(base / 30 + Math.sin(i) * 8))),
    dailyEnd: day(0, now),
    link: 'https://mp.example.com/article',
  });
  return [
    mk(1, '示例文章：一人公司第一周，我把工具栈压到了 5 个', 2, 2100),
    mk(2, '示例文章：用 Notion 把任务、稿件和 OKR 放进一个看板', 8, 860),
    mk(3, '示例文章：自动化发布小红书，我踩过的 6 个坑', 15, 3400),
    mk(4, '示例文章：每周复盘只要 20 分钟', 24, 620),
    mk(5, '示例文章：接私活前先回答这 3 个问题', 38, 1280),
  ];
}

// ---------------------------------------------------------------- 工时记录（首页热力图 / 工作内容分布 / 周报）

/** 确定性伪随机（mulberry32）——同一个 `seed` 永远产出同一序列，演示数据可复现。 */
function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_LINE_PICK: Array<[WorkLine, number]> = [
  ['content', 0.4],
  ['xhs', 0.3],
  ['demo', 0.15],
  ['agent', 0.07],
  ['infra', 0.05],
  ['other', 0.03],
];

const DEMO_NOTES: Record<WorkType, string[]> = {
  产品研发: ['修落地页样式', '写导出脚本', '整理订阅流程'],
  内容运营: ['写公众号长文', '剪一条小红书笔记', '回复社群提问'],
  Growth流量增长: ['研究引流关键词', '做一次渠道复盘', '试投小额推广'],
  AI自动化: ['写定时采集脚本', '调发布流水线', '整理 prompt 模板'],
  平台运维: ['更新依赖与安全补丁', '检查站点可用性', '跑数据备份'],
  商业化变现: ['整理续费名单', '调整定价页', '写会员招募文案'],
  客户咨询服务: ['回复咨询邮件', '做一次需求沟通', '整理常见问题'],
  经营管理: ['更新每周计划', '记一笔收入', '整理发票与合同'],
  学习研究: ['读行业长文并做笔记', '试验新工具', '复盘一个失败实验'],
};

/**
 * 近 90 天的虚构工时：工作日约 5–7h、周末约 0–3h，按产品线权重分配到 9 种工作类型。
 * 完全由 `seed` 决定（相对 `now`），不读任何外部数据；只在演示模式下由 WorkLogService.seedDemo 写入本地演示库。
 */
export function demoWorkLogEntries(now = Date.now(), seed = 20260601): WorkInput[] {
  const rand = mulberry32(seed);
  const out: WorkInput[] = [];
  const pickLine = (): WorkLine => {
    let r = rand();
    for (const [line, w] of DEMO_LINE_PICK) {
      r -= w;
      if (r <= 0) return line;
    }
    return 'other';
  };
  const dateOf = (offset: number) => {
    const d = new Date(now - offset * DAY);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  for (let offset = 89; offset >= 0; offset -= 1) {
    const weekday = new Date(now - offset * DAY).getDay();
    const isWeekend = weekday === 0 || weekday === 6;
    // 大部分工作日干活，约 1/4 的周末完全不记
    if (isWeekend && rand() < 0.3) continue;
    if (!isWeekend && rand() < 0.08) continue;
    let hoursLeft = isWeekend ? rand() * 3 : 4 + rand() * 3;
    let n = 0;
    while (hoursLeft >= 0.5 && n < 3) {
      const h = Math.min(hoursLeft, Math.round((1 + rand() * 2.5) * 4) / 4);
      if (h < 0.25) break;
      const type = WORK_TYPES[Math.floor(rand() * WORK_TYPES.length)] as WorkType;
      const notes = DEMO_NOTES[type];
      out.push({
        date: dateOf(offset),
        line: pickLine(),
        type,
        hours: h,
        note: notes[Math.floor(rand() * notes.length)],
        outcome: rand() < 0.25 ? '完成了（演示）' : null,
      });
      hoursLeft -= h;
      n += 1;
    }
  }
  return out;
}
