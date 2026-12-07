import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { OpenclawOverview, PipelineItem, PipelineOverview } from '../types';
import {
  STATUS_ORDER,
  ageLabel,
  buildInsight,
  formatPct,
  sparkHeights,
  statusLabel,
  statusSegments,
} from '../features/pipeline/pipelinePresentation';
import { cellTitle, cellTone, formatAgo } from '../lib/format';
import { usePlugins } from '../plugins';

const REFRESH_MS = 5 * 60_000;

function Chip({ label, value, tone, hint }: { label: string; value: string; tone: 'ok' | 'warn' | 'bad'; hint?: string }) {
  return (
    <div className={`oc-chip oc-chip--${tone}`} title={hint}>
      <span className="oc-chip-label">{label}</span>
      <strong className="oc-chip-value">{value}</strong>
    </div>
  );
}

function ItemList({ items, empty }: { items: PipelineItem[]; empty: string }) {
  if (items.length === 0) return <div className="empty-state"><p>{empty}</p></div>;
  return (
    <ul className="pl-items">
      {items.map((it) => (
        <li key={it.id}>
          <span className="oc-mono pl-age">{ageLabel(it.ageDays)}</span>
          <span className="nb-badge pl-cat">{it.category}</span>
          <a className="pl-title" href={it.url} target="_blank" rel="noreferrer" title={it.title}>{it.title}</a>
        </li>
      ))}
    </ul>
  );
}

export default function PipelinePage() {
  const [data, setData] = useState<PipelineOverview | null>(null);
  const [runs, setRuns] = useState<OpenclawOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const openclawEnabled = usePlugins().enabled.includes('openclaw');

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    const [p, o] = await Promise.allSettled([
      api.getPipeline(refresh),
      openclawEnabled ? api.getOpenclawOverview(14) : Promise.reject(new Error('plugin disabled')),
    ]);
    if (p.status === 'fulfilled') {
      setData(p.value);
      setError('');
    } else {
      setError((p.reason as Error).message);
    }
    if (o.status === 'fulfilled') setRuns(o.value);
    setLoading(false);
  }, [openclawEnabled]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  const insight = data && data.source.ok ? buildInsight(data) : null;
  const dailyHeights = data ? sparkHeights(data.daily.map((d) => d.total)) : [];
  const produced14 = data ? data.daily.reduce((a, d) => a + d.total, 0) : 0;
  const todayReview = data?.review.length ?? 0;

  return (
    <div className="ui-page oc-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">P-10 · PIPELINE</div>
          <h1>内容流水线</h1>
          <p className="nb-muted oc-sub">
            只读视图 · 稿件来自 Notion 内容管理库（仅读标题、分类、状态、日期与链接）{openclawEnabled ? ' · 发布动态来自自动化任务运行记录' : ''}
          </p>
        </div>
        <button className="nb-btn" onClick={() => void load(true)} disabled={loading}>{loading ? '刷新中…' : '立即刷新'}</button>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {data && !data.source.ok && <div className="ui-alert ui-alert--warn">{data.source.error || 'Notion 数据暂不可用'}</div>}

      {data && data.source.ok && (
        <>
          {insight && <div className={`pl-insight pl-insight--${insight.level}`}>{insight.text}</div>}

          <div className="oc-chips">
            <Chip label="总稿件" value={String(data.totals.total)} tone="ok" />
            <Chip label="草稿积压" value={String(data.totals.draftBacklog)} tone={data.totals.draftBacklog >= 50 ? 'bad' : data.totals.draftBacklog >= 20 ? 'warn' : 'ok'} />
            <Chip label="超 3 天未处理" value={String(data.totals.staleDrafts)} tone={data.totals.staleDrafts >= 30 ? 'bad' : data.totals.staleDrafts >= 10 ? 'warn' : 'ok'} />
            <Chip label="已发布 / 占比" value={`${data.totals.byStatus.Published ?? 0} · ${formatPct(data.totals.publishedRate)}`} tone={(data.totals.publishedRate ?? 0) < 0.2 ? 'warn' : 'ok'} hint="Status = Published 的稿件；未必代表没发，可能是没回填状态" />
            <Chip label="近 48h 新稿" value={String(todayReview)} tone={todayReview > 0 ? 'warn' : 'ok'} hint="待你审核" />
            <Chip label="近 14 天产出" value={`${produced14} 篇`} tone="ok" />
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">F-01</span>各类稿件漏斗（按分类 × 状态）</h2>
            <div className="pl-legend">
              {STATUS_ORDER.map((s) => (
                <span key={s}><i className={`pl-seg pl-seg--${s.replace(' ', '')}`} />{statusLabel(s)}</span>
              ))}
            </div>
            <div className="pl-funnel">
              {data.funnel.map((f) => (
                <div key={f.category} className="pl-funnel-row">
                  <span className="pl-funnel-name" title={f.category}>{f.category}</span>
                  <span className="pl-funnel-bar" role="img" aria-label={`${f.category}：${f.total} 篇`}>
                    {statusSegments(f.counts).map((s) => (
                      <span
                        key={s.status}
                        className={`pl-seg pl-seg--${s.status.replace(' ', '')}`}
                        style={{ width: `${s.pct}%` }}
                        title={`${statusLabel(s.status)} ${s.count}`}
                      />
                    ))}
                  </span>
                  <span className="pl-funnel-count">{f.total}</span>
                  <span className="nb-muted pl-funnel-detail">
                    {statusSegments(f.counts).map((s) => `${statusLabel(s.status)} ${s.count}`).join(' · ')}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="oc-two">
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">D-02</span>近 14 天每日产出</h2>
              <div className="pl-spark" role="img" aria-label="近 14 天每日新增稿件数">
                {data.daily.map((d, i) => (
                  <div key={d.date} className="pl-spark-col" title={`${d.date}：${d.total} 篇\n${Object.entries(d.byCategory).map(([c, n]) => `${c} ${n}`).join('\n')}`}>
                    <span className="pl-spark-num">{d.total || ''}</span>
                    <span className="pl-spark-bar" style={{ height: dailyHeights[i] }} />
                    <span className="pl-spark-day">{d.date.slice(8)}</span>
                  </div>
                ))}
              </div>
              <p className="nb-muted oc-note">每格为当日在 Notion 新建的稿件数（含各类选题任务）。</p>
            </div>

            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">T-03</span>标题观察</h2>
              <dl className="oc-kv oc-kv--col">
                <div><dt>近 14 天标题数（不含日报/按日期命名的汇总页）</dt><dd>{data.titles.recent}</dd></div>
                <div><dt>平均标题长度</dt><dd>{data.titles.avgLength ?? '—'} 字（建议 25–30）</dd></div>
              </dl>
              {data.titles.duplicatedPhrases.length > 0 && (
                <>
                  <p className="pl-sub">重复出现的标题片段</p>
                  <ul className="oc-list">
                    {data.titles.duplicatedPhrases.map((d) => (
                      <li key={d.phrase}><span className="oc-mono">{d.phrase}…</span><span /><span className="nb-muted">{d.count} 次</span></li>
                    ))}
                  </ul>
                  <p className="nb-muted oc-note">可能是模板句式被反复使用，也可能是同一选题被多个任务重复写了稿。</p>
                </>
              )}
            </div>
          </div>

          {runs && runs.publishActivity.length > 0 && (
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">P-04</span>各平台发布动态 · 最近 {runs.days.length} 天</h2>
              <div className="oc-legend">
                <span><i className="oc-cell oc-cell--ok" />全部成功</span>
                <span><i className="oc-cell oc-cell--mixed" />有成有败</span>
                <span><i className="oc-cell oc-cell--fail" />全部失败</span>
                <span><i className="oc-cell oc-cell--none" />无运行</span>
                <span className="nb-muted">（来自自动发布任务的运行结果，左旧右新）</span>
              </div>
              <div className="oc-table-wrap">
                <table className="oc-table">
                  <thead><tr><th>平台</th><th>最近 {runs.days.length} 天</th><th>成功</th><th>失败</th><th>连续天数</th><th>最近成功</th><th>启用任务</th></tr></thead>
                  <tbody>
                    {runs.publishActivity.map((p) => (
                      <tr key={p.platform} className={p.enabledJobs === 0 ? 'oc-row--off' : ''}>
                        <td className="oc-job-name" title={p.jobs.join('\n')}>{p.platform}{p.enabledJobs === 0 && <span className="nb-badge oc-badge-off">全部禁用</span>}</td>
                        <td>
                          <div className="oc-cells">
                            {p.cells.map((c) => <span key={c.date} className={`oc-cell oc-cell--${cellTone(c)}`} title={cellTitle(c)} />)}
                          </div>
                        </td>
                        <td className="oc-num">{p.okTotal}</td>
                        <td className={`oc-num ${p.failedTotal > p.okTotal ? 'oc-rate-text--bad' : ''}`}>{p.failedTotal}</td>
                        <td className="oc-num">{p.streakDays} 天</td>
                        <td className="oc-num">{formatAgo(p.lastOkAt)}</td>
                        <td className="oc-num" title={p.jobs.join('\n')}>{p.enabledJobs}/{p.jobs.length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="nb-muted oc-note">公众号目前没有自动发布任务（只出稿，需手动复制发布），所以不在表中。</p>
            </div>
          )}

          <div className="oc-two">
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">R-05</span>待审核（近 48 小时新稿）</h2>
              <ItemList items={data.review} empty="近 48 小时没有新稿。" />
            </div>
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">B-06</span>积压最久的草稿（前 20）</h2>
              <ItemList items={data.stale} empty="没有超过 3 天的积压草稿。" />
            </div>
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">P-07</span>最近已发布（Status = Published）</h2>
            {data.published.length === 0 ? (
              <div className="empty-state"><p>还没有标记为已发布的稿件。</p></div>
            ) : (
              <ul className="pl-items pl-items--pub">
                {data.published.map((p) => (
                  <li key={p.id}>
                    <span className="oc-mono pl-age">{p.publishDate ?? '—'}</span>
                    <span className="nb-badge pl-cat">{p.category}</span>
                    <a className="pl-title" href={p.url} target="_blank" rel="noreferrer" title={p.title}>{p.title}</a>
                    {p.link ? <a className="nb-btn pl-link" href={p.link} target="_blank" rel="noreferrer">原文</a> : <span className="nb-muted">无链接</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {!data && loading && <div className="empty-state"><p>正在读取 Notion…</p></div>}
    </div>
  );
}
