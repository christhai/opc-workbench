import type { MetricView } from '../../types';

export function formatValue(value: number, unit: string): string {
  const n = value >= 10_000 ? `${(value / 10_000).toFixed(value >= 100_000 ? 0 : 1)} 万` : Number.isInteger(value) ? String(value) : value.toFixed(2);
  return unit === '元' ? `¥${n}` : `${n} ${unit}`;
}

export type DeltaTone = 'good' | 'bad' | 'flat' | 'none';

export function formatDelta(m: Pick<MetricView, 'delta' | 'higherIsBetter' | 'unit' | 'previous'>): { text: string; tone: DeltaTone } {
  if (m.delta == null || !m.previous) return { text: '—', tone: 'none' };
  if (m.delta === 0) return { text: '持平', tone: 'flat' };
  const up = m.delta > 0;
  const good = up === m.higherIsBetter;
  const abs = formatValue(Math.abs(m.delta), m.unit);
  return { text: `${up ? '▲' : '▼'} ${abs}`, tone: good ? 'good' : 'bad' };
}

export function ageText(m: Pick<MetricView, 'ageDays' | 'stale'>): { text: string; tone: 'ok' | 'stale' | 'none' } {
  if (m.ageDays == null) return { text: '未录入', tone: 'none' };
  const text = m.ageDays === 0 ? '今天' : `${m.ageDays} 天前`;
  return { text: m.stale ? `${text} · 该更新了` : text, tone: m.stale ? 'stale' : 'ok' };
}

/** Points for a tiny inline SVG polyline (x spread evenly, y inverted, flat series drawn mid-height). */
export function sparkPoints(values: number[], width = 90, height = 24, pad = 2): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;
  return values
    .map((v, i) => {
      const x = pad + i * step;
      const y = span === 0 ? height / 2 : pad + (1 - (v - min) / span) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function share(part: number | undefined, total: number | undefined): string {
  if (!part && part !== 0) return '—';
  if (!total) return '—';
  const pct = (part / total) * 100;
  return `${pct < 1 ? pct.toFixed(2) : pct.toFixed(1)}%`;
}

export function todayKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
