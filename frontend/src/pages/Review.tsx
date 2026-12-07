import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import type { WeeklyReportResponse } from '../types';
import { formatValue } from '../features/products/metricsPresentation';
import { fmtHours } from '../features/worklog/worklogPresentation';
import {
  bucketTone,
  changeText,
  dayOfWeekIndex,
  hasGoals,
  historyRows,
  prevWeekStart,
  reviewToForm,
  weekRangeLabel,
} from '../features/review/reviewPresentation';

const SEVERITY_TEXT = { high: '高', medium: '中', low: '低' } as const;
const HISTORY_METRICS: Array<{ id: string; label: string; unit: string }> = [
  { id: 'wechat_followers', label: '公众号用户', unit: '人' },
  { id: 'zsxq_valid_members', label: '社群有效成员', unit: '人' },
  { id: 'zsxq_income_month', label: '社群本月收入', unit: '元' },
  { id: 'xhs_followers', label: '小红书粉丝', unit: '人' },
  { id: 'demo_revenue', label: '示例产品本月收入', unit: '元' },
];

export default function ReviewPage() {
  const [data, setData] = useState<WeeklyReportResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [form, setForm] = useState(reviewToForm(undefined));
  const formWeek = useRef('');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState('');

  const load = useCallback(async (collect = false) => {
    setLoading(true);
    try {
      const r = await api.getWeeklyReport(collect);
      setData(r);
      setError('');
      if (formWeek.current !== r.report.weekStart) {
        formWeek.current = r.report.weekStart;
        const mine = r.reviews.find((x) => x.weekStart === r.report.weekStart);
        setForm(reviewToForm(mine));
        setSavedAt(mine?.updatedAt ?? '');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const report = data?.report;
  const work = report?.sections.work;
  const dayIdx = report ? dayOfWeekIndex(report.today, report.weekStart) : 1;
  const goals = data && report ? data.reviews.find((r) => r.weekStart === prevWeekStart(report.weekStart)) : undefined;
  const history = useMemo(() => (data ? historyRows(data.snapshots, data.reviews) : []), [data]);

  const copy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('复制失败：浏览器不允许访问剪贴板');
    }
  };

  const save = async () => {
    if (!report) return;
    setSaving(true);
    try {
      const r = await api.putReview(report.weekStart, form);
      setSavedAt(r.review.updatedAt);
      setData((d) => (d ? { ...d, reviews: [r.review, ...d.reviews.filter((x) => x.weekStart !== r.review.weekStart)].sort((a, b) => b.weekStart.localeCompare(a.weekStart)) } : d));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ui-page oc-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">R-07 · WEEKLY REVIEW</div>
          <h1>周报与复盘</h1>
          <p className="nb-muted oc-sub">
            {report ? `本周 ${weekRangeLabel(report.weekStart)}（今天是第 ${dayIdx} 天）· ` : ''}和 OpenClaw、每周日晚 Telegram 周报是同一份数据；下面“复盘”由你来写。
          </p>
        </div>
        <div className="oc-filters">
          <button className="nb-btn" onClick={() => void copy()} disabled={!report}>{copied ? '已复制' : '复制周报文字'}</button>
          <button className="nb-btn nb-btn--primary" onClick={() => void load(true)} disabled={loading}>{loading ? '读取中…' : '重新采集并刷新'}</button>
        </div>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {report && Object.keys(report.errors).length > 0 && (
        <div className="ui-alert ui-alert--warn">有部分数据没读到：{Object.entries(report.errors).map(([k, v]) => `${k}（${v}）`).join('、')}</div>
      )}

      {report && (
        <>
          {report.attention.length > 0 && (
            <div className="ui-module rv-attention">
              <h2 className="ui-module-title"><span className="ui-code">!</span>需要注意</h2>
              <ul>{report.attention.map((a) => <li key={a}>{a}</li>)}</ul>
            </div>
          )}

          {hasGoals(goals) && goals && (
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">G</span>本周的目标（来自上周复盘）</h2>
              <ul className="rv-goals">
                {goals.mainOutcome && <li><strong>主成果</strong>{goals.mainOutcome}</li>}
                {goals.secondaryOutcomes.filter(Boolean).map((s) => <li key={s}><strong>次成果</strong>{s}</li>)}
                {goals.notDoing && <li><strong>明确不做</strong>{goals.notDoing}</li>}
              </ul>
            </div>
          )}

          {work && (
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">W</span>本周投入 vs 计划</h2>
              <div className="wl-chips">
                <div className="wl-chip"><span>本周已投入</span><strong>{fmtHours(work.weekHours)}</strong><em>/ 计划 {fmtHours(work.planHours)}</em></div>
                <div className="wl-chip"><span>上周合计</span><strong>{fmtHours(work.lastWeekHours)}</strong></div>
                <div className="wl-chip"><span>有记录的天数</span><strong>{work.daysLogged} / 7</strong></div>
                <div className="wl-chip"><span>今天</span><strong>{fmtHours(work.dayHours)}</strong></div>
              </div>
              <div className="wl-budget rv-budget">
                {work.buckets.map((b) => {
                  const tone = bucketTone(b, dayIdx);
                  const scale = Math.max(b.planned, b.actual, 1);
                  return (
                    <div key={b.bucket} className="wl-budget-row">
                      <div className="wl-budget-head">
                        <span className="wl-budget-label">{b.label}</span>
                        <span className="wl-budget-num">{fmtHours(b.actual)} / {b.planned > 0 ? fmtHours(b.planned) : '—'}{b.pct != null ? `（${b.pct}%）` : ''}</span>
                      </div>
                      <div className="wl-track" role="img" aria-label={`${b.label} 已投入 ${fmtHours(b.actual)}，计划 ${fmtHours(b.planned)}`}>
                        <span className={`wl-fill wl-fill--${tone}`} style={{ width: `${(b.actual / scale) * 100}%` }} />
                        {b.planned > 0 && <span className="wl-mark" style={{ left: `${(b.planned / scale) * 100}%` }} />}
                      </div>
                      {(tone === 'bad' || tone === 'warn') && <div className={`wl-hint wl-hint--${tone}`}>{b.bucket === 'unplanned' ? '计划外投入' : '超出计划'}</div>}
                      {tone === 'low' && <div className="wl-hint wl-hint--low">本周快结束了，投入明显偏少</div>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {report.sections.metrics && (
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">D</span>数据与近一周变化</h2>
              <div className="rv-lines">
                {Object.entries(report.sections.metrics.lines).map(([lineId, line]) => (
                  <div key={lineId} className="mt-line">
                    <h3 className="mt-line-title">{line.label}</h3>
                    <ul className="mt-list">
                      {line.metrics.map((m) => {
                        const c = changeText(m);
                        return (
                          <li key={m.id} className="mt-row">
                            <div className="mt-row-main rv-metric-main">
                              <span className="mt-label" title={m.label}>{m.label}</span>
                              <strong className="mt-value">{formatValue(m.value, m.unit)}</strong>
                              <span className={`mt-delta mt-delta--${c.tone}`}>{c.text}</span>
                            </div>
                            {m.stale && <div className="mt-row-sub"><span className="mt-age mt-age--stale">数据偏旧（{m.asOf}）</span></div>}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
              {report.sections.metrics.staleManual.length > 0 && <p className="nb-muted oc-note">需要你手动更新：{report.sections.metrics.staleManual.join('、')}</p>}
            </div>
          )}

          <div className="oc-two">
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">A</span>建议处理</h2>
              {report.sections.actions?.actions.length ? (
                <ol className="rv-actions">
                  {report.sections.actions.actions.map((a) => (
                    <li key={a.title}>
                      <span className={`nb-badge rv-sev rv-sev--${a.severity}`}>{SEVERITY_TEXT[a.severity]}</span>
                      <span className="rv-action-main"><strong>{a.title}</strong><span className="nb-muted">{a.why}</span></span>
                    </li>
                  ))}
                </ol>
              ) : <div className="empty-state"><p>没有需要特别处理的事项。</p></div>}
            </div>

            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">T</span>待办聚焦与打卡</h2>
              {report.sections.todo?.focus.length ? (
                <ol className="rv-actions">
                  {report.sections.todo.focus.map((f) => (
                    <li key={f.title}><span className="rv-action-main"><strong>{f.title}</strong><span className="nb-muted">{f.reason}</span></span></li>
                  ))}
                </ol>
              ) : <div className="empty-state"><p>没有特别需要聚焦的事项。</p></div>}
              {report.sections.checkin && <p className="nb-muted oc-note">今天打卡 {report.sections.checkin.done}/{report.sections.checkin.total}，连续全部完成 {report.sections.checkin.fullStreak} 天。</p>}
              {report.sections.pipeline?.ok && (
                <p className="nb-muted oc-note">内容草稿积压 {report.sections.pipeline.draftBacklog} 篇（超过 3 天没处理 {report.sections.pipeline.staleDrafts} 篇）。</p>
              )}
            </div>
          </div>

          {report.sections.openclaw && (
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">O</span>自动化健康（近 7 天）</h2>
              <div className="oc-chips">
                {report.sections.openclaw.agents.map((a) => (
                  <div key={a.id} className={`oc-chip oc-chip--${a.successRate7d == null ? 'warn' : a.successRate7d < 70 ? 'bad' : a.successRate7d < 90 ? 'warn' : 'ok'}`}>
                    <span className="oc-chip-label">{a.id}</span>
                    <strong className="oc-chip-value">{a.successRate7d ?? '—'}%</strong>
                    <span className="oc-chip-label">{a.failed7d} 次失败 / {a.runs7d} 次</span>
                  </div>
                ))}
              </div>
              {report.sections.openclaw.worstJobs.length > 0 && (
                <p className="nb-muted oc-note">最不稳定的任务：{report.sections.openclaw.worstJobs.map((j) => `${j.name} ${j.successRate}%`).join('；')}</p>
              )}
            </div>
          )}

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">R</span>复盘（你来写）</h2>
            <p className="nb-muted oc-note">只保存在本机。不用写很多，每项一两句话；下周一打开这里，会把“下周的目标”显示在页面上方。</p>
            <form className="rv-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <label className="rv-wide">这周哪项投入没有产生预期结果？学到了什么？
                <textarea rows={3} maxLength={400} value={form.reflection} onChange={(e) => setForm({ ...form, reflection: e.target.value })} placeholder="例如：AI agent 学习超出计划 2.5 倍，但公众号只投入了 1.5 小时，涨粉没有变化" />
              </label>
              <label className="rv-wide">下周唯一主成果
                <input type="text" maxLength={400} value={form.mainOutcome} onChange={(e) => setForm({ ...form, mainOutcome: e.target.value })} placeholder="例如：上线社群续期优惠，并给到期成员发提醒" />
              </label>
              <label>下周次成果 1
                <input type="text" maxLength={400} value={form.secondaryOutcomes[0]} onChange={(e) => setForm({ ...form, secondaryOutcomes: [e.target.value, form.secondaryOutcomes[1]] })} />
              </label>
              <label>下周次成果 2
                <input type="text" maxLength={400} value={form.secondaryOutcomes[1]} onChange={(e) => setForm({ ...form, secondaryOutcomes: [form.secondaryOutcomes[0], e.target.value] })} />
              </label>
              <label className="rv-wide">下周明确不做什么
                <input type="text" maxLength={400} value={form.notDoing} onChange={(e) => setForm({ ...form, notDoing: e.target.value })} placeholder="例如：不再调整工作台的样式" />
              </label>
              <div className="rv-save">
                <button className="nb-btn nb-btn--primary" type="submit" disabled={saving}>{saving ? '保存中…' : '保存复盘'}</button>
                {savedAt && <span className="nb-muted">已保存于 {new Date(savedAt).toLocaleString('zh-CN')}</span>}
              </div>
            </form>
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">H</span>最近几周</h2>
            {history.length === 0 ? (
              <div className="empty-state"><p>还没有历史快照。每次打开这个页面或每周日晚发周报时，会自动记下本周的关键数字，几周后这里就能看趋势。</p></div>
            ) : (
              <div className="oc-table-wrap">
                <table className="oc-table rv-history">
                  <thead>
                    <tr>
                      <th>周</th><th>投入 / 计划</th>
                      {HISTORY_METRICS.map((m) => <th key={m.id}>{m.label}</th>)}
                      <th>复盘与目标</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.weekStart}>
                        <td className="oc-mono">{h.label}</td>
                        <td>{fmtHours(h.hours)} / {fmtHours(h.planHours)}</td>
                        {HISTORY_METRICS.map((m) => (
                          <td key={m.id}>
                            {h.metrics[m.id] != null ? formatValue(h.metrics[m.id], m.unit) : '—'}
                            {h.deltas[m.id] != null && h.deltas[m.id] !== 0 && <span className={`rv-delta ${(h.deltas[m.id] as number) > 0 ? 'rv-delta--up' : 'rv-delta--down'}`}> {(h.deltas[m.id] as number) > 0 ? '▲' : '▼'}{formatValue(Math.abs(h.deltas[m.id] as number), m.unit)}</span>}
                          </td>
                        ))}
                        <td className="rv-hist-review">{h.review ? (h.review.mainOutcome || h.review.reflection || '（已写，内容为空）') : <span className="nb-muted">未写</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {!report && !error && <div className="empty-state"><p>正在生成周报…</p></div>}
    </div>
  );
}
