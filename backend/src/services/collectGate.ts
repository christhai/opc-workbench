import { MetricsError } from './businessMetrics';
import type { WorkLogStore } from './workLog';

/**
 * 读取后台数据时的“礼貌”机制：
 * - 同一个网站出现“频率限制 / 需要重新登录”时，自动读取先暂停一段时间，不再每次打开页面都去重试；
 * - 自动读取之间加一点随机间隔，避免几个后台在同一秒被连续访问；
 * - 你在页面上手动点“重新读取”不受暂停限制（但同一个页面 10 分钟内只会真的读一次）。
 */

export type Site = 'zsxq' | 'wechat' | 'xhs';

export const SITE_LABEL: Record<Site, string> = { zsxq: '私域社群', wechat: '公众号后台', xhs: '小红书创作中心' };

/** 平台明确提示“请求太频繁”：暂停 24 小时 */
export const RATE_LIMIT_PAUSE_MS = 24 * 3_600_000;
/** 需要重新登录：暂停 6 小时（你重新登录后可以手动点“重新读取”立刻恢复） */
export const LOGIN_PAUSE_MS = 6 * 3_600_000;
/** 手动重新读取的最短间隔 */
export const MANUAL_MIN_INTERVAL_MS = 10 * 60_000;

const RATE_LIMIT_CODES = new Set(['ZSXQ_RATE_LIMITED', 'WECHAT_RATE_LIMITED', 'XHS_RATE_LIMITED']);
const LOGIN_CODES = new Set(['ZSXQ_NOT_LOGGED_IN', 'ZSXQ_INCOME_DENIED', 'WECHAT_NOT_LOGGED_IN', 'XHS_NOT_LOGGED_IN']);

export function pauseFor(err: unknown): { ms: number; kind: 'rate' | 'login' } | null {
  if (!(err instanceof MetricsError)) return null;
  if (RATE_LIMIT_CODES.has(err.code)) return { ms: RATE_LIMIT_PAUSE_MS, kind: 'rate' };
  if (LOGIN_CODES.has(err.code)) return { ms: LOGIN_PAUSE_MS, kind: 'login' };
  return null;
}

export class CollectGate {
  constructor(private readonly store: WorkLogStore) {
    store.database.exec('CREATE TABLE IF NOT EXISTS collector_pause (site TEXT PRIMARY KEY, until_ms INTEGER NOT NULL, reason TEXT NOT NULL)');
  }

  /** 这个网站现在是否在暂停自动读取 */
  paused(site: Site, now = Date.now()): { untilMs: number; reason: string } | null {
    const row = this.store.database.prepare('SELECT until_ms AS untilMs, reason FROM collector_pause WHERE site = ?').get(site) as { untilMs: number; reason: string } | undefined;
    return row && row.untilMs > now ? row : null;
  }

  pause(site: Site, ms: number, reason: string, now = Date.now()): void {
    this.store.database.prepare('INSERT INTO collector_pause (site, until_ms, reason) VALUES (?, ?, ?) ON CONFLICT(site) DO UPDATE SET until_ms = excluded.until_ms, reason = excluded.reason').run(site, now + ms, reason);
  }

  clear(site: Site): void {
    this.store.database.prepare('DELETE FROM collector_pause WHERE site = ?').run(site);
  }

  /** 读取失败后调用：遇到“频率限制 / 要重新登录”就暂停自动读取 */
  noteFailure(site: Site, err: unknown, now = Date.now()): void {
    const p = pauseFor(err);
    if (p) this.pause(site, p.ms, (err as MetricsError).message, now);
  }

  /** 自动读取前调用：如果在暂停期就直接抛错（不会去访问网站） */
  assertOpen(site: Site, now = Date.now()): void {
    const p = this.paused(site, now);
    if (!p) return;
    const until = new Date(p.untilMs).toLocaleString('zh-CN', { hour12: false });
    throw new MetricsError('COLLECT_PAUSED', `${SITE_LABEL[site]}已暂停自动读取到 ${until}（${p.reason}）；确认没问题后，可以在页面上手动点“重新读取”`);
  }

  /** 手动读取成功后恢复自动读取 */
  noteSuccess(site: Site): void {
    this.clear(site);
  }
}

/** 自动读取多个后台时，两次之间随机等 2~8 秒（测试环境不等） */
export async function politePause(): Promise<void> {
  if (process.env.VITEST) return;
  const ms = 2000 + Math.floor(Math.random() * 6000);
  await new Promise((r) => setTimeout(r, ms));
}
