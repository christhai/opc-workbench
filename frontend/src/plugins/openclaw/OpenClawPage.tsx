import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import type { OpenclawJob, OpenclawOverview } from '../../types';
import { formatDuration } from '../../components/widgets';
import SkillsPanel from './SkillsPanel';
import {
  REASON_LABEL,
  cellTitle,
  cellTone,
  formatAgo,
  formatClock,
  formatRate,
  formatTokens,
  hoursTone,
  rateTone,
  shortModel,
  type Tone,
} from './openclawPresentation';

const REFRESH_MS = 60_000;

function Chip({ label, value, tone, hint }: { label: string; value: string; tone: Tone; hint?: string }) {
  return (
    <div className={`oc-chip oc-chip--${tone}`} title={hint}>
      <span className="oc-chip-label">{label}</span>
      <strong className="oc-chip-value">{value}</strong>
    </div>
  );
}

function AgentCard({ agent }: { agent: OpenclawOverview['agents'][number] }) {
  const tone = rateTone(agent.successRate7d);
  return (
    <div className="ui-module oc-agent">
      <div className="oc-agent-head">
        <h2 className="ui-module-title"><span className="ui-code">AG</span>{agent.id}</h2>
        <span className="nb-badge">{agent.jobsEnabled}/{agent.jobsTotal} 任务启用</span>
      </div>
      <div className="oc-agent-rate">
        <span className={`oc-rate oc-rate--${tone}`}>{formatRate(agent.successRate7d)}</span>
        <span className="nb-muted">近 7 天成功率</span>
      </div>
      <dl className="oc-kv">
        <div><dt>运行</dt><dd>{agent.runs7d} 次</dd></div>
        <div><dt>失败</dt><dd>{agent.failed7d} 次</dd></div>
        <div><dt>平均耗时</dt><dd>{agent.avgDurationMs7d ? formatDuration(agent.avgDurationMs7d) : '—'}</dd></div>
        <div><dt>Tokens</dt><dd>{formatTokens(agent.tokens7d)}</dd></div>
        <div><dt>最近运行</dt><dd>{formatAgo(agent.lastRunAt)}</dd></div>
      </dl>
    </div>
  );
}

function JobRow({ job }: { job: OpenclawJob }) {
  return (
    <tr className={job.enabled ? '' : 'oc-row--off'}>
      <td className="oc-job-name" title={job.name}>
        {job.name}
        {!job.enabled && <span className="nb-badge oc-badge-off">已禁用</span>}
        {job.running && <span className="nb-badge oc-badge-run">运行中</span>}
      </td>
      <td><span className="nb-badge">{job.agent}</span></td>
      <td className="oc-mono oc-sched" title={job.schedule}>{job.schedule}</td>
      <td className="oc-mono">{job.kind === 'script' ? '脚本' : shortModel(job.model)}</td>
      <td>
        <div className="oc-cells" role="img" aria-label={`${job.name} 最近 ${job.cells.length} 天运行情况`}>
          {job.cells.map((c) => (
            <span key={c.date} className={`oc-cell oc-cell--${cellTone(c)}`} title={cellTitle(c)} />
          ))}
        </div>
      </td>
      <td className={`oc-num oc-rate-text oc-rate-text--${rateTone(job.successRate)}`}>{job.runs ? formatRate(job.successRate) : '—'}</td>
      <td className="oc-num">{job.avgDurationMs ? formatDuration(job.avgDurationMs) : '—'}</td>
      <td className="oc-num">{formatAgo(job.lastRunAt)}</td>
    </tr>
  );
}

export default function OpenClawPage() {
  const [data, setData] = useState<OpenclawOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [agentFilter, setAgentFilter] = useState('all');
  const [showDisabled, setShowDisabled] = useState(true);
  const [onlyProblems, setOnlyProblems] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.getOpenclawOverview(14));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  const jobs = useMemo(() => {
    if (!data) return [];
    return data.jobs
      .filter((j) => (agentFilter === 'all' ? true : j.agent === agentFilter))
      .filter((j) => (showDisabled ? true : j.enabled))
      .filter((j) => (onlyProblems ? j.failed > 0 : true));
  }, [data, agentFilter, showDisabled, onlyProblems]);

  const maxReason = Math.max(1, ...(data?.failureReasons.map((r) => r.count) ?? [1]));
  const loginOk = data?.loginCheck ? data.loginCheck.results.filter((r) => r.state === 'ok').length : 0;
  const loginTotal = data?.loginCheck?.results.length ?? 0;

  return (
    <div className="ui-page oc-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">O-09 · OPENCLAW</div>
          <h1>OpenClaw 控制台</h1>
          <p className="nb-muted oc-sub">
            只读视图 · 数据来自 OpenClaw 运行记录（cron_run_logs）与本机状态文件
            {data ? ` · 更新于 ${formatClock(Date.parse(data.generatedAt))}（每分钟自动刷新）` : ''}
          </p>
        </div>
        <button className="nb-btn" onClick={() => void load()} disabled={loading}>
          {loading ? '刷新中…' : '立即刷新'}
        </button>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {data && !data.dataSource.available && (
        <div className="ui-alert ui-alert--warn">{data.dataSource.error || 'OpenClaw 数据暂不可用'}</div>
      )}

      {data && (
        <>
          <div className="oc-chips">
            <Chip label="网关" value={data.services.gateway.up ? '运行中' : '无响应'} tone={data.services.gateway.up ? 'ok' : 'bad'} />
            <Chip
              label="Chrome 9222"
              value={data.services.chrome9222.up ? `在线 · ${data.services.chrome9222.pages ?? 0} 标签` : '离线'}
              tone={!data.services.chrome9222.up ? 'bad' : (data.services.chrome9222.pages ?? 0) > 15 ? 'warn' : 'ok'}
              hint="发布脚本使用的浏览器；标签过多说明有泄漏"
            />
            <Chip label="Chrome 18800" value={data.services.chrome18800.up ? '在线' : '离线'} tone={data.services.chrome18800.up ? 'ok' : 'warn'} />
            <Chip
              label="本地备份"
              value={data.backup ? `${data.backup.ok ? '正常' : '失败'} · ${data.backup.ageHours}h 前` : '无记录'}
              tone={!data.backup ? 'bad' : !data.backup.ok ? 'bad' : hoursTone(data.backup.ageHours, 30, 50)}
              hint={data.backup ? `${data.backup.snapshots} 份快照 · ${data.backup.message}` : undefined}
            />
            <Chip
              label="登录态"
              value={data.loginCheck ? `${loginOk}/${loginTotal} 已登录` : '无记录'}
              tone={!data.loginCheck ? 'warn' : loginOk === loginTotal ? 'ok' : 'bad'}
              hint={data.loginCheck ? `巡检于 ${data.loginCheck.ageHours}h 前` : undefined}
            />
            <Chip
              label="磁盘剩余"
              value={data.host.diskFreeGb != null ? `${data.host.diskFreeGb} GB` : '—'}
              tone={data.host.diskFreeGb == null ? 'warn' : data.host.diskFreeGb < 10 ? 'bad' : data.host.diskFreeGb < 25 ? 'warn' : 'ok'}
            />
          </div>

          <div className="oc-agents">
            {data.agents.map((a) => <AgentCard key={a.id} agent={a} />)}
          </div>

          <div className="ui-module">
            <div className="oc-module-head">
              <h2 className="ui-module-title"><span className="ui-code">J-01</span>任务健康 · 最近 {data.days.length} 天</h2>
              <div className="oc-filters">
                <select className="oc-select" value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} aria-label="按 agent 筛选">
                  <option value="all">全部 agent</option>
                  {data.agents.map((a) => <option key={a.id} value={a.id}>{a.id}</option>)}
                </select>
                <label className="oc-check"><input type="checkbox" checked={showDisabled} onChange={(e) => setShowDisabled(e.target.checked)} />显示已禁用</label>
                <label className="oc-check"><input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />只看有失败的</label>
              </div>
            </div>
            <div className="oc-legend">
              <span><i className="oc-cell oc-cell--ok" />全部成功</span>
              <span><i className="oc-cell oc-cell--mixed" />有成有败</span>
              <span><i className="oc-cell oc-cell--fail" />全部失败</span>
              <span><i className="oc-cell oc-cell--none" />无运行</span>
              <span className="nb-muted">（日期按本机时区，左旧右新）</span>
            </div>
            <div className="oc-table-wrap">
              <table className="oc-table">
                <thead>
                  <tr><th>任务</th><th>Agent</th><th>调度</th><th>模型</th><th>近 {data.days.length} 天</th><th>成功率</th><th>平均耗时</th><th>最近</th></tr>
                </thead>
                <tbody>
                  {jobs.length === 0 ? (
                    <tr><td colSpan={8} className="oc-empty">没有符合条件的任务</td></tr>
                  ) : jobs.map((j) => <JobRow key={j.id} job={j} />)}
                </tbody>
              </table>
            </div>
          </div>

          <div className="oc-two">
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">F-02</span>失败原因分布</h2>
              {data.failureReasons.length === 0 ? (
                <div className="empty-state"><p>近 {data.days.length} 天没有失败，状态良好。</p></div>
              ) : (
                <div className="oc-bars">
                  {data.failureReasons.map((r) => (
                    <div key={r.reason} className="oc-bar-row">
                      <span className="oc-bar-label">{REASON_LABEL[r.reason]}</span>
                      <span className="oc-bar-track"><span className="oc-bar-fill" style={{ width: `${(r.count / maxReason) * 100}%` }} /></span>
                      <span className="oc-bar-count">{r.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">M-03</span>模型使用</h2>
              <table className="oc-table oc-table--tight">
                <thead><tr><th>模型</th><th>次数</th><th>成功率</th><th>回退</th><th>Tokens</th></tr></thead>
                <tbody>
                  {data.models.map((m) => (
                    <tr key={`${m.provider}/${m.model}`}>
                      <td className="oc-mono">{m.model}<span className="nb-muted"> · {m.provider}</span></td>
                      <td className="oc-num">{m.runs}</td>
                      <td className="oc-num">{formatRate(m.ok + m.failed ? m.ok / (m.ok + m.failed) : null)}</td>
                      <td className="oc-num" title="任务配置的主模型之外实际使用该模型的次数">{m.fallbackRuns}</td>
                      <td className="oc-num">{formatTokens(m.tokens)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">F-03</span>最近失败（最多 30 条）</h2>
            {data.failures.length === 0 ? (
              <div className="empty-state"><p>没有失败记录。</p></div>
            ) : (
              <ul className="oc-failures">
                {data.failures.map((f, i) => (
                  <li key={`${f.jobId}-${f.at}-${i}`}>
                    <span className="oc-mono oc-fail-time">{formatClock(f.at)}</span>
                    <span className="nb-badge oc-reason">{REASON_LABEL[f.reason]}</span>
                    <strong className="oc-fail-job">{f.jobName}</strong>
                    <span className="oc-fail-msg" title={f.message}>{f.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <SkillsPanel />

          <div className="oc-three">
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">N-04</span>即将执行</h2>
              <ul className="oc-list">
                {data.upcoming.map((u) => (
                  <li key={u.jobId}>
                    <span className="oc-mono oc-list-time">{formatClock(u.at)}</span>
                    <span className="oc-list-name" title={u.name}>{u.name}</span>
                    <span className="nb-muted">{formatAgo(u.at)}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">H-05</span>主机与内存</h2>
              <dl className="oc-kv oc-kv--col">
                <div><dt>负载（1/5/15 分钟）</dt><dd>{data.host.loadAvg.map((n) => n.toFixed(1)).join(' / ')} · {data.host.cpuCount} 核</dd></div>
                <div><dt>内存可用</dt><dd>{data.host.memAvailableGb ?? '—'} / {data.host.memTotalGb} GB · 交换区已用 {data.host.swapUsedGb ?? '—'} GB</dd></div>
                <div><dt>磁盘</dt><dd>剩余 {data.host.diskFreeGb ?? '—'} / {data.host.diskTotalGb ?? '—'} GB</dd></div>
                <div><dt>已开机</dt><dd>{Math.round(data.host.uptimeHours / 24)} 天</dd></div>
              </dl>
              <div className="oc-mem">
                {data.host.openclawMemoryMb.map((m) => (
                  <div key={m.label}><span>{m.label}</span><strong>{m.rssMb} MB</strong><span className="nb-muted">{m.processes} 进程</span></div>
                ))}
              </div>
              <p className="nb-muted oc-note">内存为进程常驻内存(RSS)，包含共享页，实际略低。</p>
            </div>

            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">L-06</span>登录态与备份</h2>
              {data.loginCheck ? (
                <ul className="oc-list">
                  {data.loginCheck.results.map((r) => (
                    <li key={r.id}>
                      <span className={`oc-dot oc-dot--${r.state === 'ok' ? 'ok' : r.state === 'logged_out' ? 'bad' : 'warn'}`} />
                      <span className="oc-list-name" title={r.detail}>{r.name}</span>
                      <span className="nb-muted">{r.state === 'ok' ? '已登录' : r.state === 'logged_out' ? '未登录' : '无法判断'}</span>
                    </li>
                  ))}
                </ul>
              ) : <div className="empty-state"><p>还没有登录巡检记录。</p></div>}
              {data.loginCheck && <p className="nb-muted oc-note">巡检于 {data.loginCheck.ageHours} 小时前</p>}
              {data.backup && (
                <p className="nb-muted oc-note">
                  备份：{data.backup.ok ? '正常' : '失败'}，{data.backup.ageHours} 小时前，共 {data.backup.snapshots} 份快照
                  {data.backup.warnings.length ? `，${data.backup.warnings.length} 条警告` : ''}
                </p>
              )}
            </div>
          </div>
        </>
      )}

      {!data && loading && <div className="empty-state"><p>正在读取 OpenClaw 数据…</p></div>}
    </div>
  );
}
