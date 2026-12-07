import type { OpenclawFailureReason } from '../../types';

// 通用的时间/单元格格式化在 ../../lib/format（各总览页也用），这里只做透出。
export { cellTone, cellTitle, formatAgo, formatClock, type CellTone } from '../../lib/format';

export const REASON_LABEL: Record<OpenclawFailureReason, string> = {
  overloaded: '模型繁忙',
  billing: '额度/余额',
  timeout: '超时',
  command: '脚本退出码≠0',
  auth: '登录/鉴权',
  other: '其他',
};

export function formatRate(rate: number | null): string {
  return rate == null ? '—' : `${Math.round(rate * 100)}%`;
}

export type Tone = 'ok' | 'warn' | 'bad';

export function rateTone(rate: number | null): Tone {
  if (rate == null) return 'warn';
  if (rate >= 0.9) return 'ok';
  return rate >= 0.7 ? 'warn' : 'bad';
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(0)}k`;
  return String(n);
}

export function shortModel(model: string | null): string {
  if (!model) return '默认';
  return model.replace(/^minimax\//, '').replace(/^stepfun\//, '').replace(/^deepseek\//, '');
}

export function hoursTone(ageHours: number, warnAfter: number, badAfter: number): Tone {
  if (ageHours >= badAfter) return 'bad';
  return ageHours >= warnAfter ? 'warn' : 'ok';
}
