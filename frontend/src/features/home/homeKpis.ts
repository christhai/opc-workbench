import type { MetricView } from '../../types';

export const HOME_KPI_KEYS = ['wechat_followers', 'wechat_reads_yesterday', 'wechat_new_yesterday', 'zsxq_members'] as const;
export type HomeKpiKey = (typeof HOME_KPI_KEYS)[number];

export const HOME_KPI_LABELS: Record<HomeKpiKey, string> = {
  wechat_followers: '公众号用户',
  wechat_reads_yesterday: '昨日阅读',
  wechat_new_yesterday: '昨日涨粉',
  zsxq_members: '社群成员',
};

export interface HomeKpiSlot {
  key: HomeKpiKey;
  label: string;
  metric: MetricView | null;
  missing: boolean;
}

export function selectHomeKpis(metrics: MetricView[]): HomeKpiSlot[] {
  const byId = new Map(metrics.map((m) => [m.id, m] as const));
  return HOME_KPI_KEYS.map((key) => {
    const metric = byId.get(key)?.latest ? (byId.get(key) as MetricView) : null;
    return { key, label: HOME_KPI_LABELS[key], metric, missing: !metric };
  });
}

export function resolveKpiKey(active: string): HomeKpiKey {
  return (HOME_KPI_KEYS as readonly string[]).includes(active) ? (active as HomeKpiKey) : 'wechat_followers';
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Points of the last `days` calendar days that actually have a snapshot (no fabricated zeros). */
export function trendPoints(metric: MetricView | null, days: 7 | 30, now = new Date()): Array<{ label: string; value: number }> {
  if (!metric) return [];
  const from = new Date(now);
  from.setDate(from.getDate() - (days - 1));
  const fromKey = dayKey(from);
  return metric.series
    .filter((p) => p.date >= fromKey && p.date <= dayKey(now))
    .map((p) => ({ label: `${Number(p.date.slice(5, 7))}/${Number(p.date.slice(8, 10))}`, value: p.value }));
}

export function formatKpi(value: number): string {
  return Math.round(value).toLocaleString('zh-CN');
}

export function kpiSubtitle(slots: HomeKpiSlot[]): string {
  const get = (k: HomeKpiKey) => slots.find((s) => s.key === k)?.metric?.latest?.value;
  const followers = get('wechat_followers');
  const members = get('zsxq_members');
  const parts = [
    followers != null ? `公众号 ${formatKpi(followers)} 位用户` : null,
    members != null ? `社群 ${formatKpi(members)} 位在籍成员` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : '还没有公众号和社群数据，点右上角“刷新公众号 / 社群数据”。';
}
