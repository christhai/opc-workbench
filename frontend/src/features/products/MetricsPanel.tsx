import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { MetricView, MetricsOverview } from '../../types';
import { LINES, type LineId } from './productStrategy';
import { ageText, formatDelta, formatValue, sparkPoints, todayKey } from './metricsPresentation';
import { formatAgo } from '../../lib/format';

function collectText(c: { configured: boolean; lastAt: string | null; lastError: string | null }): string {
  if (!c.configured) return '未配置（.env.local 设置 WORKBENCH_CDP_URL 后自动采集）';
  return `${c.lastAt ? `（上次 ${formatAgo(Date.parse(c.lastAt))}）` : ''}${c.lastError ? ` · ${c.lastError}` : ''}`;
}

interface Draft {
  metric: string;
  date: string;
  value: string;
  note: string;
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="mt-spark mt-spark--empty" aria-hidden="true">—</span>;
  return (
    <svg className="mt-spark" width="90" height="24" viewBox="0 0 90 24" role="img" aria-label="趋势">
      <polyline points={sparkPoints(values)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="miter" />
    </svg>
  );
}

export default function MetricsPanel({ order }: { order: LineId[] }) {
  const [data, setData] = useState<MetricsOverview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveError, setSaveError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api.getMetrics());
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!data || !Object.values(data.collect).some((c) => c.running)) return undefined;
    const t = window.setTimeout(() => void load(), 4000);
    return () => window.clearTimeout(t);
  }, [data, load]);

  const collect = async () => {
    setBusy(true);
    try {
      const r = await api.collectMetrics('all');
      setData(r.overview);
      setError(r.errors.length ? r.errors.map((e) => `${e.source === 'zsxq' ? '私域社群' : e.source === 'wechat' ? '公众号' : e.source === 'xhs' ? '小红书' : e.source}：${e.message}`).join('；') : '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    setSaveError('');
    try {
      await api.recordMetric({ date: draft.date, metric: draft.metric, value: Number(draft.value), note: draft.note || undefined });
      setDraft(null);
      await load();
    } catch (e) {
      setSaveError((e as Error).message);
    }
  };

  const byLine = (line: LineId): MetricView[] => data?.metrics.filter((m) => m.line === line) ?? [];
  const staleManual = data ? data.metrics.filter((m) => m.source === 'manual' && m.stale).length : 0;

  return (
    <div className="ui-module">
      <div className="oc-module-head">
        <h2 className="ui-module-title"><span className="ui-code">S-02</span>经营指标 · 流量、会员、收入</h2>
        <div className="oc-filters">
          {data && staleManual > 0 && <span className="nb-badge pf-modified">{staleManual} 项手动指标待更新</span>}
          <button className="nb-btn pf-small" onClick={() => void collect()} disabled={busy}>{busy ? '采集中…' : '刷新自动数据'}</button>
        </div>
      </div>
      <p className="nb-muted oc-note pf-lead">
        公众号、私域社群（含收入）、小红书创作中心（曝光、观看、点赞、收藏、涨粉）都可以自动采集：在 .env.local 里设置 WORKBENCH_CDP_URL 指向已登录各后台的 Chrome（--remote-debugging-port=9222）；示例产品的指标需要你手动录入（点“录入”，约 1 分钟）。数据只存在本机数据库。
      </p>
      {error && <div className="ui-alert ui-alert--warn">{error}</div>}
      {data && (
        <p className="nb-muted oc-note">
          自动采集：公众号{collectText(data.collect.wechat)}；
          私域社群{collectText(data.collect.zsxq)}；
          小红书创作中心{collectText(data.collect.xhs)}。
          每天首次打开本页会自动采集一次。
        </p>
      )}
      {data && order.every((line) => byLine(line).length === 0) && <p className="nb-muted oc-note">这条产品线还没有经营指标。</p>}
      <div className="mt-grid">
        {order.filter((line) => byLine(line).length > 0).map((line) => {
          const meta = LINES.find((l) => l.id === line)!;
          return (
            <div key={line} className="mt-line">
              <h3 className="mt-line-title">{meta.name}</h3>
              <ul className="mt-list">
                {byLine(line).map((m) => {
                  const d = formatDelta(m);
                  const a = ageText(m);
                  const editing = draft?.metric === m.id;
                  return (
                    <li key={m.id} className="mt-row">
                      <div className="mt-row-main">
                        <span className="mt-label" title={m.hint}>{m.label}</span>
                        <strong className="mt-value">{m.latest ? formatValue(m.latest.value, m.unit) : '—'}</strong>
                        <span className={`mt-delta mt-delta--${d.tone}`}>{d.text}</span>
                        <Spark values={m.series.slice(-12).map((s) => s.value)} />
                      </div>
                      <div className="mt-row-sub">
                        <span className={`mt-age mt-age--${a.tone}`}>{a.text}</span>
                        {m.source === 'manual' ? (
                          <button className="nb-btn pf-small" onClick={() => { setSaveError(''); setDraft(editing ? null : { metric: m.id, date: todayKey(), value: m.latest ? String(m.latest.value) : '', note: '' }); }}>
                            {editing ? '取消' : '录入'}
                          </button>
                        ) : <span className="nb-badge">自动</span>}
                      </div>
                      {editing && draft && (
                        <form className="mt-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                          <input type="date" value={draft.date} max={todayKey()} onChange={(e) => setDraft({ ...draft, date: e.target.value })} aria-label="日期" />
                          <input type="number" step="any" min="0" placeholder={`数值（${m.unit}）`} value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} aria-label="数值" autoFocus />
                          <input type="text" maxLength={60} placeholder="备注（可选）" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} aria-label="备注" />
                          <button className="nb-btn nb-btn--primary pf-small" type="submit" disabled={draft.value.trim() === ''}>保存</button>
                          {saveError && <span className="mt-form-error">{saveError}</span>}
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
