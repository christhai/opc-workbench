import { describe, it, expect } from 'vitest';
import { LINES } from '../features/products/productStrategy';
import { NAV_GROUPS, allRoutes, buildNavGroups, isGroupLinkActive, isInGroup, isLeafActive, leafKey } from './navConfig';
import type { FrontendPlugin } from '../plugins';

const fakePlugin = (id: string): FrontendPlugin => ({
  id,
  navLabel: `插件 · ${id}`,
  route: `/${id}`,
  icon: null,
  description: 'test plugin',
  Page: (() => null) as unknown as FrontendPlugin['Page'],
});

describe('navConfig', () => {
  it('has eight numbered base groups in order, with no plugin entries', () => {
    expect(NAV_GROUPS.map((g) => g.code)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08']);
    expect(NAV_GROUPS.map((g) => g.label)).toEqual([
      '经营驾驶舱', 'OPC 经营规划', '本周执行', '产品管理', '内容与获客', '收入变现', '周报与复盘', '设置',
    ]);
    expect(NAV_GROUPS.some((g) => g.label.includes('OpenClaw'))).toBe(false);
  });

  it('inserts enabled plugin groups before 周报与复盘 and renumbers without gaps', () => {
    const groups = buildNavGroups([fakePlugin('openclaw')]);
    expect(groups.map((g) => g.code)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09']);
    expect(groups.map((g) => g.label)).toEqual([
      '经营驾驶舱', 'OPC 经营规划', '本周执行', '产品管理', '内容与获客', '收入变现', '插件 · openclaw', '周报与复盘', '设置',
    ]);
    expect(allRoutes(groups)).toContain('/openclaw');
  });

  it('keeps every existing page reachable', () => {
    expect(allRoutes().sort()).toEqual(
      ['/', '/ceo', '/checkin', '/income', '/performance', '/pipeline', '/products', '/products/content', '/products/demo', '/products/xhs', '/review', '/settings', '/todos'].sort(),
    );
    expect(allRoutes()).not.toContain('/openclaw');
  });

  it('uses unique keys and only marks real pages as links', () => {
    const keys = NAV_GROUPS.flatMap((g) => [g.to ? leafKey({ to: g.to, label: g.label }) : null, ...(g.items ?? []).map(leafKey)]).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
    const pending = NAV_GROUPS.filter((g) => g.pending);
    expect(pending).toEqual([]);
    expect(NAV_GROUPS.find((g) => g.label === '周报与复盘')).toMatchObject({ code: '07', to: '/review' });
  });

  it('lists the three product lines under 产品管理', () => {
    const products = NAV_GROUPS.find((g) => g.label === '产品管理')!;
    expect(products.items!.map((i) => [i.label, i.line, i.to])).toEqual([
      ['公众号业务', 'content', '/products/content'],
      ['小红书业务', 'xhs', '/products/xhs'],
      ['示例产品', 'demo', '/products/demo'],
    ]);
    expect(isLeafActive({ to: '/products/demo', line: 'demo' }, '/products/demo')).toBe(true);
    expect(isLeafActive({ to: '/products/demo', line: 'demo' }, '/products/xhs')).toBe(false);
  });

  it('gives every product line its own sub-entry under 产品管理 (add a line → add a nav entry)', () => {
    const products = NAV_GROUPS.find((g) => g.label === '产品管理')!;
    expect(products.items!.map((i) => i.line).sort()).toEqual(LINES.map((l) => l.id).sort());
    for (const l of LINES) expect(products.items!.find((i) => i.line === l.id)!.to).toBe(`/products/${l.id}`);
  });

  it('keeps the product sub-entries visible on the overview and on every product page', () => {
    const products = NAV_GROUPS.find((g) => g.label === '产品管理')!;
    expect([isInGroup(products, '/products'), isInGroup(products, '/products/xhs'), isInGroup(products, '/productsX'), isInGroup(products, '/todos')]).toEqual([true, true, false, false]);
    expect(isInGroup({ to: undefined }, '/products')).toBe(false);
  });

  it('computes active states, including the per-line sub-links', () => {
    expect(isLeafActive({ to: '/' }, '/', '')).toBe(true);
    expect(isLeafActive({ to: '/' }, '/todos', '')).toBe(false);
    expect(isLeafActive({ to: '/todos' }, '/todos', '')).toBe(true);
    expect(isLeafActive({ to: '/products/demo', line: 'demo' }, '/products/demo', '')).toBe(true);
    expect(isLeafActive({ to: '/products/demo', line: 'demo' }, '/products/content', '')).toBe(false);
    expect(isLeafActive({ to: '/products/demo', line: 'demo' }, '/products', '')).toBe(false);
    const products = NAV_GROUPS.find((g) => g.code === '04')!;
    expect(isGroupLinkActive(products, '/products', '')).toBe(true);
    expect(isGroupLinkActive(products, '/products/demo', '')).toBe(false);
    expect(isGroupLinkActive(products, '/todos', '')).toBe(false);
  });
});
