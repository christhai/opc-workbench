import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import type { AutomationJob, AutomationOverview, AutomationSourceId } from '../../types';
import { cellTitle, cellTone, formatAgo, formatClock, formatRate, rateTone } from '../openclaw/openclawPresentation';

const REFRESH_MS = 60_000;

function Chip({ label, value }: { label: string; value: string }) {
  return (
    <div className="oc-chip oc-chip--ok">
      <span className="oc-chip-label">{label}</span>
      <strong className="oc-chip-value">{value}</strong>
    </div>
  );
}

function JobRow({ job, showStats }: { job: AutomationJob; showStats: boolean }) {
  const off = job.enabled === false;
  return (
    <tr className={off ? 'oc-row--off' : ''}>
      <td className="oc-job-name" title={job.description ?? job.name}>
        {job.name}
        {off && <span className="nb-badge oc-badge-off">已暂停</span>}
        {job.description && <div className="nb-muted" style={{ fontSize: 12, fontWeight: 400 }}>{job.description}</div>}
      </td>
      <td className="oc-mono oc-sched" title={job.schedule ?? ''}>{job.schedule ?? '—'}</td>
      <td className="oc-mono">{job.model ?? '默认'}</td>
      <td>{job.skills.length ? job.skills.join('、') : '—'}</td>
      {showStats && (
        <>
          <td>
            <div className="oc-cells" role="img" aria-label={`${job.name} 最近 ${job.cells.length} 天运行情况`}>
              {job.cells.map((c) => <span key={c.date} className={`oc-cell oc-cell--${cellTone(c)}`} title={cellTitle(c)} />)}
            </div>
          </td>
          <td className={`oc-num oc-rate-text oc-rate-text--${rateTone(job.successRate)}`}>{job.runs ? formatRate(job.successRate) : '—'}</td>
          <td className="oc-num">{formatAgo(job.lastRunAt)}</td>
          <td className="oc-num">{formatAgo(job.nextRunAt)}</td>
        </>
      )}
    </tr>
  );
}

/** WorkBuddy / Claude Code 共用：只读任务清单。来源没有暴露的字段显示“—”，不编造。 */
export default function AutomationSourcePanel({ source, label }: { source: AutomationSourceId; label: string }) {
  const [data, setData] = useState<AutomationOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.getAutomationOverview(source, 14));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [source]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  // Claude Code 没有暴露运行记录，不显示统计列，避免一排空白误导成“从未运行”。
  const showStats = source !== 'claude-code';
  const summary = useMemo(() => {
    const jobs = data?.jobs ?? [];
    const ok = jobs.reduce((s, j) => s + j.ok, 0);
    const failed = jobs.reduce((s, j) => s + j.failed, 0);
    const last = Math.max(0, ...jobs.map((j) => j.lastRunAt ?? 0));
    return { total: jobs.length, enabled: jobs.filter((j) => j.enabled !== false).length, rate: ok + failed ? ok / (ok + failed) : null, runs: ok + failed, last: last || null };
  }, [data]);

  return (
    <div className="ui-page oc-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">O-09 · {source.toUpperCase()}</div>
          <h1>{label} 自动化</h1>
          <p className="nb-muted oc-sub">
            只读视图 · 不读取提示词
            {data ? ` · 更新于 ${formatClock(Date.parse(data.generatedAt))}（每分钟自动刷新）` : ''}
          </p>
        </div>
        <button className="nb-btn" onClick={() => void load()} disabled={loading}>{loading ? '刷新中…' : '立即刷新'}</button>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {data && !data.dataSource.available && <div className="ui-alert ui-alert--warn">{data.dataSource.error || `${label} 数据暂不可用`}</div>}
      {data?.dataSource.available && data.dataSource.note && <div className="ui-alert ui-alert--warn">{data.dataSource.note}</div>}

      {data && data.dataSource.available && (
        <>
          <div className="oc-chips">
            <Chip label="任务总数" value={String(summary.total)} />
            <Chip label="未暂停" value={String(summary.enabled)} />
            {showStats && <Chip label={`近 ${data.days.length} 天运行`} value={`${summary.runs} 次`} />}
            {showStats && <Chip label="成功率" value={formatRate(summary.rate)} />}
            {showStats && <Chip label="最近运行" value={formatAgo(summary.last)} />}
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">J-01</span>任务清单</h2>
            {data.jobs.length === 0 ? (
              <div className="empty-state"><p>没有读取到任务。</p></div>
            ) : (
              <div className="oc-table-wrap">
                <table className="oc-table">
                  <thead>
                    <tr>
                      <th>任务</th><th>调度</th><th>模型</th><th>技能</th>
                      {showStats && <><th>近 {data.days.length} 天</th><th>成功率</th><th>最近</th><th>下次</th></>}
                    </tr>
                  </thead>
                  <tbody>{data.jobs.map((j) => <JobRow key={j.id} job={j} showStats={showStats} />)}</tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {!data && loading && <div className="empty-state"><p>正在读取 {label} 数据…</p></div>}
    </div>
  );
}
