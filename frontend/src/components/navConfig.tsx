import type { ReactNode } from 'react';
import { Article } from 'pixelarticons/react/Article.js';
import { Chart } from 'pixelarticons/react/Chart.js';
import { Check } from 'pixelarticons/react/Check.js';
import { Coins } from 'pixelarticons/react/Coins.js';
import { Compass } from 'pixelarticons/react/Compass.js';
import type { FrontendPlugin } from '../plugins';
import { IconHome, IconTodo, IconChart, IconScan, IconSettings } from './icons';

export interface NavLeaf {
  label: string;
  to?: string;
  /** “产品管理”下的单个产品（有自己的页面 /products/<line>） */
  line?: 'content' | 'xhs' | 'demo';
  icon?: ReactNode;
  /** 尚未实现的页面：只显示，不可点击 */
  pending?: boolean;
}

export interface NavGroup {
  code: string;
  label: string;
  /** 组本身就是一个页面（没有独立标题行） */
  to?: string;
  icon?: ReactNode;
  pending?: boolean;
  items?: NavLeaf[];
}

const ic = { width: 22, height: 22 };

/** 一级导航按经营流程组织：先决策，再执行，再看产品、增长、自动化、复盘。 */
const BASE_GROUPS: Array<Omit<NavGroup, 'code'>> = [
  { label: '经营驾驶舱', to: '/', icon: <IconHome /> },
  { label: 'OPC 经营规划', to: '/ceo', icon: <Compass {...ic} /> },
  {
    label: '本周执行',
    items: [
      { label: '待办', to: '/todos', icon: <IconTodo /> },
      { label: '每日打卡', to: '/checkin', icon: <Check {...ic} /> },
    ],
  },
  {
    label: '产品管理',
    to: '/products',
    icon: <Chart {...ic} />,
    items: [
      { label: '公众号业务', to: '/products/content', line: 'content' },
      { label: '小红书业务', to: '/products/xhs', line: 'xhs' },
      { label: '示例产品', to: '/products/demo', line: 'demo' },
    ],
  },
  {
    label: '内容与获客',
    items: [
      { label: '内容流水线', to: '/pipeline', icon: <Article {...ic} /> },
      { label: '内容表现', to: '/performance', icon: <IconChart /> },
    ],
  },
  { label: '收入变现', to: '/income', icon: <Coins {...ic} /> },
  { label: '周报与复盘', to: '/review', icon: <IconScan /> },
  { label: '设置', to: '/settings', icon: <IconSettings /> },
];

/** 插件提供的一级入口插在「周报与复盘」之前；序号统一重新编排，不会有空洞。 */
export function buildNavGroups(plugins: FrontendPlugin[] = []): NavGroup[] {
  const groups: Array<Omit<NavGroup, 'code'>> = [...BASE_GROUPS];
  const insertAt = groups.findIndex((g) => g.label === '周报与复盘');
  for (const p of plugins.filter((x) => !x.hideFromNav)) {
    groups.splice(insertAt, 0, { label: p.navLabel, to: p.route, icon: p.icon });
  }
  return groups.map((g, i) => ({ ...g, code: String(i + 1).padStart(2, '0') }));
}

/** 不含插件的基础导航（插件未启用 / 接口还没返回时先渲染这个）。 */
export const NAV_GROUPS: NavGroup[] = buildNavGroups();

export function leafKey(leaf: Pick<NavLeaf, 'to' | 'line' | 'label'>): string {
  return leaf.to ?? `pending:${leaf.label}`;
}

export function isLeafActive(leaf: Pick<NavLeaf, 'to' | 'line'>, pathname: string, _search = ''): boolean {
  if (!leaf.to) return false;
  if (leaf.line) return pathname === leaf.to;
  if (leaf.to === '/') return pathname === '/';
  return pathname === leaf.to || pathname.startsWith(`${leaf.to}/`);
}

/** 带有子入口的组主入口：只有在没有选中任何子入口时才算选中。 */
export function isGroupLinkActive(group: NavGroup, pathname: string, search: string): boolean {
  if (!group.to) return false;
  if (group.items?.some((i) => i.line && isLeafActive(i, pathname, search))) return false;
  return isLeafActive({ to: group.to }, pathname, search);
}

/** 当前页面是不是这个组自己的页面或它的子页面（产品管理下的每个产品都有自己的页面：/products/<产品>） */
export function isInGroup(group: Pick<NavGroup, 'to'>, pathname: string): boolean {
  return !!group.to && (pathname === group.to || pathname.startsWith(`${group.to}/`));
}

export function allRoutes(groups: NavGroup[] = NAV_GROUPS): string[] {
  const out = new Set<string>();
  for (const g of groups) {
    if (g.to) out.add(g.to);
    for (const i of g.items ?? []) if (i.to) out.add(i.to);
  }
  return [...out];
}
