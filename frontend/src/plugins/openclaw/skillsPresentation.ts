import type { SkillEntry } from '../../types';

const DAY = 86_400_000;

export const AGENT_LABEL: Record<string, string> = { main: 'main', managed: '托管' };
export const agentLabel = (id: string): string => AGENT_LABEL[id] ?? id;

export function versionLabel(s: Pick<SkillEntry, 'version'>): string {
  return s.version ? `v${s.version.replace(/^v/i, '')}` : '未标版本';
}

export function formatDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export type Recency = 'new' | 'recent' | 'old';

export function recency(lastModified: number, now = Date.now()): Recency {
  const age = now - lastModified;
  return age <= 7 * DAY ? 'new' : age <= 30 * DAY ? 'recent' : 'old';
}

export function agoText(ms: number, now = Date.now()): string {
  const days = Math.floor((now - ms) / DAY);
  if (days < 1) {
    const hours = Math.max(0, Math.floor((now - ms) / 3_600_000));
    return hours < 1 ? '刚刚' : `${hours} 小时前`;
  }
  return days < 60 ? `${days} 天前` : `${Math.round(days / 30)} 个月前`;
}

/** 一句话：这个技能最近改了什么 */
export function latestChangeLine(s: Pick<SkillEntry, 'changes' | 'recentFiles'>, now = Date.now()): string {
  const c = s.changes[0];
  if (c && now - c.at <= 30 * DAY) return `${formatDate(c.at)}　${c.summary}`;
  if (s.recentFiles.length) {
    const names = s.recentFiles.slice(0, 4).map((f) => f.path.split('/').pop());
    return `${formatDate(s.recentFiles[0].at)}　改过 ${s.recentFiles.length} 个文件：${names.join('、')}${s.recentFiles.length > 4 ? ' 等' : ''}`;
  }
  return '近两周没有改动';
}

export function driftText(s: Pick<SkillEntry, 'drift'>): string | null {
  return s.drift ? `副本不一致：${agentLabel(s.drift.newerAgent)} 里的较新，有 ${s.drift.differentFiles} 个文件不同` : null;
}

export function changeDetail(c: SkillEntry['changes'][number]): string[] {
  return [...c.added.map((p) => `＋ ${p}`), ...c.modified.map((p) => `～ ${p}`), ...c.removed.map((p) => `－ ${p}`)];
}
