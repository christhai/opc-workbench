export function formatNumber(n: number): string {
  if (n >= 10000) {
    return (n / 10000).toFixed(n >= 100000 ? 0 : 1) + 'w';
  }
  if (n >= 1000) {
    return (n / 1000).toFixed(1) + 'k';
  }
  return String(n);
}

export function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return '0秒';
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m <= 0) return `${s}秒`;
  return `${m}分${s}秒`;
}
