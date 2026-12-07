/** 自动化任务按天聚合的一格（{date, ok, failed}），OpenClaw 插件和各总览页共用。 */
export interface JobCell {
  date: string;
  ok: number;
  failed: number;
}

export type CellTone = 'none' | 'ok' | 'mixed' | 'fail';

export function cellTone(cell: JobCell): CellTone {
  if (cell.ok === 0 && cell.failed === 0) return 'none';
  if (cell.failed === 0) return 'ok';
  return cell.ok === 0 ? 'fail' : 'mixed';
}

export function cellTitle(cell: JobCell): string {
  if (cell.ok === 0 && cell.failed === 0) return `${cell.date}：无运行`;
  return `${cell.date}：成功 ${cell.ok} · 失败 ${cell.failed}`;
}

export function formatAgo(ms: number | null, now = Date.now()): string {
  if (ms == null) return '—';
  const diff = now - ms;
  const abs = Math.abs(diff);
  const unit = abs < 3_600_000 ? `${Math.max(1, Math.round(abs / 60_000))} 分钟` : abs < 86_400_000 ? `${Math.round(abs / 3_600_000)} 小时` : `${Math.round(abs / 86_400_000)} 天`;
  return diff >= 0 ? `${unit}前` : `${unit}后`;
}

export function formatClock(ms: number | null): string {
  if (ms == null) return '—';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
