import type { ChannelStats, ProjectView } from '../../types';

export function scheduleLabel(s: ProjectView['schedule'], weeks: number): string {
  if (!s.start) return '还没开始';
  if (!s.started) return `计划 ${s.start} 开始`;
  if (s.weekNumber && s.weekNumber > weeks) return `周期已结束（${s.start} ~ ${s.end}）`;
  return `第 ${s.weekNumber} / ${weeks} 周 · 还剩 ${s.daysLeft} 天（${s.start} ~ ${s.end}）`;
}

export function formatLeadsPerHour(v: number | null): string {
  return v == null ? '—' : `${v} 个咨询 / 小时`;
}

export function formatVisitRate(v: number | null): string {
  return v == null ? '—' : `${v}%（每 100 次曝光 ${v} 次产品访问）`;
}

export function hoursProgress(p: Pick<ProjectView, 'totals' | 'hoursBudget'>): { pct: number; tone: 'ok' | 'warn' | 'bad' } {
  const pct = p.hoursBudget > 0 ? Math.round((p.totals.hours / p.hoursBudget) * 100) : 0;
  return { pct: Math.min(pct, 100), tone: pct > 100 ? 'bad' : pct >= 80 ? 'warn' : 'ok' };
}

export function taskLabel(t: ProjectView['tasks']): string {
  return t ? `${t.done} / ${t.total} 个任务完成${t.doing ? `，${t.doing} 个进行中` : ''}` : '任务进度读取不到';
}

export function weekLabel(weekStart: string): string {
  return weekStart.slice(5).replace('-', '/') + ' 起';
}

export type WeeklyForm = { date: string; posts: string; hours: string; impressions: string; visits: string; leads: string; note: string };

export function emptyForm(today: string): WeeklyForm {
  return { date: today, posts: '', hours: '', impressions: '', visits: '', leads: '', note: '' };
}

/** 表单 → 提交内容：只提交填了的数字；填了但不是数字的返回错误。 */
export function buildWeeklyPayload(f: WeeklyForm): { body?: Record<string, number | string>; error?: string } {
  const body: Record<string, number | string> = {};
  const labels: Record<string, string> = { posts: '发布条数', hours: '制作工时', impressions: '曝光', visits: '产品有效访问', leads: '有效咨询' };
  for (const k of Object.keys(labels) as Array<keyof typeof labels>) {
    const raw = f[k as keyof WeeklyForm].trim();
    if (!raw) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return { error: `${labels[k]}要填 0 或正数` };
    body[k] = n;
  }
  if (!Object.keys(body).length) return { error: '至少填一个数字' };
  if (f.date) body.date = f.date;
  if (f.note.trim()) body.note = f.note.trim();
  return { body };
}

/** 渠道后台近 7 日数据 → 展示用的“名称：数字”列表（没有的不显示） */
export function channelStatItems(s: ChannelStats): Array<{ label: string; value: string }> {
  const n = (v: number | null) => (v == null ? null : v.toLocaleString('en-US'));
  const items: Array<[string, string | null]> = [
    ['曝光', n(s.impressions)], ['观看', n(s.views)], ['封面点击率', s.ctrPct == null ? null : `${s.ctrPct}%`], ['点赞', n(s.likes)], ['收藏', n(s.collects)],
    ['评论', n(s.comments)], ['分享', n(s.shares)], ['主页访客', n(s.profileVisits)], ['净涨粉', s.netFollowers == null ? null : `${s.netFollowers > 0 ? '+' : ''}${s.netFollowers}`], ['粉丝总数', n(s.followers)],
  ];
  return items.filter((i): i is [string, string] => i[1] != null).map(([label, value]) => ({ label, value }));
}

export function localDay(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
