import type { WorkMix, WorkMixRow, WorkMixWindow } from '../../types';

export const WINDOW_LABEL: Record<WorkMixWindow, string> = { week: '本周', d30: '近 30 天', quarter: '本季度' };
export const WINDOW_ORDER: WorkMixWindow[] = ['week', 'd30', 'quarter'];

/** 每类工作大概是什么（名字取自 Notion 的 Sub-Catalog，括号里是白话） */
export const SUB_HINT: Record<string, string> = {
  产品研发: '做产品、写代码、做功能',
  内容运营: '写文章、整理资料、运营内容',
  Growth流量增长: '宣传推广、引流、SEO、渠道',
  AI自动化: '做自动化、AI 工具、OpenClaw',
  平台运维: '服务器、安全、备份、稳定性',
  商业化变现: '定价、收款、变现方案',
  客户咨询服务: '给客户做诊断、咨询、搭建、交付',
  经营管理: '规划、决策、OKR、复盘、财务',
  学习研究: '学新工具、做实验、调研',
  未分类: 'Notion 任务还没填 Sub-Catalog',
};

export function fmtHours(h: number): string {
  return `${Math.round(h * 10) / 10}h`;
}

export function windowHours(rows: WorkMixRow[], w: WorkMixWindow): number {
  return Math.round(rows.reduce((a, r) => a + r.hours[w], 0) * 100) / 100;
}

export function share(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

/** 窗口内工时最多的分类；没有工时就返回 null */
export function topByHours(rows: WorkMixRow[], w: WorkMixWindow): { sub: string; hours: number; pct: number } | null {
  const total = windowHours(rows, w);
  const top = [...rows].sort((a, b) => b.hours[w] - a.hours[w])[0];
  return top && top.hours[w] > 0 ? { sub: top.sub, hours: top.hours[w], pct: share(top.hours[w], total) } : null;
}

export function summaryLine(mix: Pick<WorkMix, 'rows'>, w: WorkMixWindow): string {
  const total = windowHours(mix.rows, w);
  const top = topByHours(mix.rows, w);
  const done = mix.rows.reduce((a, r) => a + r.doneIn[w], 0);
  if (!top) return `${WINDOW_LABEL[w]}还没有可对应的工时记录；完成了 ${done} 件任务（完成情况从工作台开始记录后累积）。`;
  return `${WINDOW_LABEL[w]}共 ${fmtHours(total)}，最多的是「${top.sub}」${fmtHours(top.hours)}（${top.pct}%）；完成了 ${done} 件任务。`;
}

/** 任务的截止日期 → 一句话 + 颜色；没有截止日期返回 null */
export function dueLabel(due: string | null, today: string): { text: string; tone: 'bad' | 'warn' | 'muted' } | null {
  if (!due) return null;
  const days = Math.round((Date.parse(`${due.slice(0, 10)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  if (days < 0) return { text: `已过期 ${-days} 天`, tone: 'bad' };
  if (days === 0) return { text: '今天到期', tone: 'bad' };
  if (days <= 3) return { text: `${days} 天后到期`, tone: 'warn' };
  return { text: `${due.slice(5, 10)} 到期`, tone: 'muted' };
}

export function trackingNote(since: string | null): string {
  if (!since) return '还没有开始记录任务状态变化；从下一次读取 Notion 开始累积。';
  return `任务“什么时候完成”是从 ${since.slice(0, 10)} 开始记录的（Notion 没有完成日期）；在这之前完成的只算进“累计已完成”。`;
}

/** 条形图宽度：最大的那一项占满，其余按比例；全是 0 就都是 0 */
export function barPct(value: number, max: number): number {
  return max > 0 ? Math.max(value > 0 ? 3 : 0, Math.round((value / max) * 100)) : 0;
}
