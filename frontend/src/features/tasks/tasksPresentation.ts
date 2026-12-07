import type { PortfolioProductId, TaskCard } from '../../types';

export const PRODUCT_NAME: Record<PortfolioProductId, string> = {
  content: '公众号业务',
  xhs: '小红书业务',
  demo: '示例产品',
  other: '未归类',
};

export const PRODUCT_ORDER: PortfolioProductId[] = ['content', 'xhs', 'demo', 'other'];

export function filterCards(cards: TaskCard[], product: PortfolioProductId | 'all'): TaskCard[] {
  return product === 'all' ? cards : cards.filter((c) => c.product === product);
}

export function countByProduct(cards: TaskCard[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of cards) out[c.product] = (out[c.product] ?? 0) + 1;
  return out;
}

/** 截止日期标签：只用日期部分，避免时区把“今天”算成别的日子。 */
export function dueLabel(due: string | null, todayKey: string): { text: string; overdue: boolean } | null {
  if (!due) return null;
  const key = due.slice(0, 10);
  const diff = Math.round((Date.parse(`${key}T00:00:00Z`) - Date.parse(`${todayKey}T00:00:00Z`)) / 86_400_000);
  if (diff < 0) return { text: `逾期 ${-diff} 天`, overdue: true };
  if (diff === 0) return { text: '今天截止', overdue: false };
  if (diff === 1) return { text: '明天截止', overdue: false };
  return { text: `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))} 截止`, overdue: false };
}

export function staleBadge(card: Pick<TaskCard, 'status' | 'staleDays'>): string | null {
  if (card.status === 'Doing' && card.staleDays >= 14) return `${card.staleDays} 天未动`;
  return null;
}

export const FOCUS_RULE_TEXT = '排序规则：逾期 > 今天截止/到期 > 高优先级 > 正在做 > 等你验收；只是“正在做”的任务最多占 3 个名额。给 Notion 任务补上 Priority 和 Due date 后，这里会更准。';
