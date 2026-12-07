export function addDaysKey(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function dateTitle(date: string, today: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(y, m - 1, d, 12).getDay()];
  const base = `${m}月${d}日 ${wd}`;
  if (date === today) return `今天 · ${base}`;
  if (date === addDaysKey(today, -1)) return `昨天 · ${base}`;
  return base;
}

export type HeatTone = 'none' | 'part' | 'full';

export function heatTone(done: number, total: number): HeatTone {
  if (done <= 0 || total <= 0) return 'none';
  return done >= total ? 'full' : 'part';
}

export function minutesLabel(min: number): string {
  if (min <= 0) return '不计时';
  if (min < 60) return `${min} 分钟`;
  return min % 60 === 0 ? `${min / 60} 小时` : `${Math.floor(min / 60)} 小时 ${min % 60} 分`;
}

export function recordedText(item: { checked: boolean; recordedMinutes: number; automated: boolean }): string {
  if (!item.checked) return '';
  if (item.recordedMinutes > 0) return `已记入工作量 ${minutesLabel(item.recordedMinutes)}`;
  return item.automated ? '已确认（自动化，不计时）' : '已完成（未计时）';
}

export function progressText(done: number, total: number, minutes: number): string {
  if (total === 0) return '没有打卡项';
  if (done === total) return `今天全部完成 · 已记入 ${minutesLabel(minutes)}`;
  return `已完成 ${done} / ${total} · 已记入 ${minutes > 0 ? minutesLabel(minutes) : '0 分钟'}`;
}
