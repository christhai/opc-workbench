import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { CeoNote, CeoOverview, WorkMix, WorkMixTask, WorkMixWindow } from '../types';
import {
  ADVISOR_URL,
  NOTE_TAGS,
  NOTE_TYPES,
  NOTE_TYPE_TONE,
  clampPct,
  experimentPeriod,
  experimentSummary,
  groupOkrs,
  periodsOf,
  progressTone,
  reviewLabel,
  staleLabel,
  statusTone,
} from '../features/ceo/ceoPresentation';
import { formatClock } from '../lib/format';
import { SUB_HINT, WINDOW_LABEL, WINDOW_ORDER, barPct, dueLabel, fmtHours, share, summaryLine, trackingNote, windowHours } from '../features/ceo/workMixPresentation';

const REFRESH_MS = 120_000;

function Chip({ label, value, tone }: { label: string; value: string | number; tone: 'ok' | 'warn' | 'bad' | 'muted' }) {
  return (
    <div className={`oc-chip oc-chip--${tone === 'muted' ? 'ok' : tone}`}>
      <span className="oc-chip-label">{label}</span>
      <strong className="oc-chip-value">{value}</strong>
    </div>
  );
}

function Bar({ pct, tone }: { pct: number | null; tone: string }) {
  return (
    <div className="ceo-bar" title={pct == null ? '还没有数字' : `${pct}%`}>
      <div className={`ceo-bar-fill ceo-bar-fill--${tone}`} style={{ width: `${clampPct(pct)}%` }} />
    </div>
  );
}

function MixTaskList({ title, items, total, empty }: { title: string; items: WorkMixTask[]; total: number; empty: string }) {
  const today = new Date().toLocaleDateString('sv-SE');
  return (
    <div className="ceo-mix-col">
      <h4>{title}（{total}）</h4>
      {items.length === 0 ? <p className="nb-muted">{empty}</p> : (
        <ul>
          {items.map((t) => {
            const due = dueLabel(t.due, today);
            return (
              <li key={t.id}>
                <a href={t.url} target="_blank" rel="noreferrer" title={t.name}>{t.name}</a>
                <span className="ceo-mix-meta">
                  {t.status === 'Review' && <span className="nb-badge">待验收</span>}
                  {t.status === 'Grooming' && <span className="nb-badge">整理中</span>}
                  {t.priority && <span className="nb-badge">{t.priority}</span>}
                  {due && <span className={`ceo-tone--${due.tone}`}>{due.text}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {items.length < total && <p className="nb-muted ceo-mix-more">还有 {total - items.length} 件，在 Notion 里看</p>}
    </div>
  );
}

function SectionError({ error }: { error: string | null }) {
  return error ? <div className="ui-alert ui-alert--warn">读取失败：{error}</div> : null;
}

export default function CeoPage() {
  const [data, setData] = useState<CeoOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [noteFilter, setNoteFilter] = useState('all');
  const [showDone, setShowDone] = useState(false);
  const [showExamples, setShowExamples] = useState(false);
  const [period, setPeriod] = useState<string | null>(null);
  const [form, setForm] = useState({ text: '', type: '洞察', tags: [] as string[], detail: '' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [mix, setMix] = useState<WorkMix | null>(null);
  const [mixWindow, setMixWindow] = useState<WorkMixWindow>('week');
  const [openSub, setOpenSub] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      const [overview, wm] = await Promise.all([api.getCeoOverview(refresh), api.getWorkMix(refresh).catch(() => null)]);
      setData(overview);
      setMix(wm);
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

  const submit = async () => {
    setSaving(true);
    setFormError('');
    try {
      await api.addCeoNote({ text: form.text, type: form.type, tags: form.tags, detail: form.detail || undefined });
      setForm({ text: '', type: form.type, tags: [], detail: '' });
      await load(true);
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (note: CeoNote, status: string) => {
    try {
      await api.setCeoNoteStatus(note.id, status);
      await load(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const decisions = data?.decisions.items ?? [];
  const periods = useMemo(() => periodsOf(data?.okrs.items ?? []), [data]);
  const activePeriod = period ?? periods[0] ?? null;
  const okr = useMemo(() => groupOkrs(data?.okrs.items ?? [], { includeExamples: showExamples, period: activePeriod }), [data, showExamples, activePeriod]);
  const notes = useMemo(
    () => (data?.notes.items ?? []).filter((n) => (noteFilter === 'all' || n.type === noteFilter) && (showDone || n.status === '新')),
    [data, noteFilter, showDone],
  );
  const t = data?.totals;

  return (
    <div className="ui-page ceo-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">C-02 · OPC PLANNING</div>
          <h1>OPC 经营规划</h1>
          <p className="nb-muted oc-sub">
            数据来自 Notion「一人公司·决策」· 通过 AI 顾问聊出来的决策和要点会出现在这里
            {data ? ` · 更新于 ${formatClock(Date.parse(data.generatedAt))}` : ''}
          </p>
        </div>
        <div className="ceo-actions">
          {data?.hubUrl && <a className="nb-btn" href={data.hubUrl} target="_blank" rel="noreferrer">打开 Notion</a>}
          {ADVISOR_URL && <a className="nb-btn" href={ADVISOR_URL} target="_blank" rel="noreferrer">AI 顾问</a>}
          <button className="nb-btn" onClick={() => void load(true)} disabled={loading}>{loading ? '刷新中…' : '立即刷新'}</button>
        </div>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {data && !data.configured && <div className="ui-alert ui-alert--warn">{data.decisions.error}</div>}

      {data?.configured && t && (
        <div className="oc-chips">
          <Chip label="到期要复盘" value={t.reviewDue} tone={t.reviewDue ? 'bad' : 'ok'} />
          <Chip label="进行中的决策" value={t.decisionsOpen} tone="muted" />
          <Chip label="讨论超 14 天没定" value={t.staleDiscussions} tone={t.staleDiscussions ? 'warn' : 'ok'} />
          <Chip label="进行中的实验" value={t.experimentsRunning} tone="muted" />
          <Chip label="未处理的要点" value={t.newNotes} tone={t.newNotes > 5 ? 'warn' : 'muted'} />
        </div>
      )}

      {mix && (
        <div className="ui-module">
          <div className="ui-module-head">
            <h2 className="ui-module-title"><span className="ui-code">W-00</span>工作内容分布（按 Sub-Catalog）</h2>
            <div className="ceo-filters">
              {WINDOW_ORDER.map((w) => (
                <button key={w} className={`nb-btn pf-small${mixWindow === w ? ' nb-btn--primary' : ''}`} onClick={() => setMixWindow(w)}>{WINDOW_LABEL[w]}</button>
              ))}
            </div>
          </div>
          {!mix.ok && <div className="ui-alert ui-alert--warn">读取 Notion 任务失败：{mix.error}。下面只有工时。</div>}
          <p className="oc-note"><strong>{summaryLine(mix, mixWindow)}</strong></p>
          <div className="oc-table-wrap">
            <table className="oc-table ceo-table">
              <thead><tr><th>工作内容</th><th>{WINDOW_LABEL[mixWindow]}工时</th><th>{WINDOW_LABEL[mixWindow]}完成</th><th>累计已完成</th><th>在办</th><th>待做</th></tr></thead>
              <tbody>
                {mix.rows.map((r) => {
                  const total = windowHours(mix.rows, mixWindow);
                  const max = Math.max(...mix.rows.map((x) => x.hours[mixWindow]));
                  return (
                    <Fragment key={r.sub}>
                      <tr className={`ceo-mix-row${openSub === r.sub ? ' ceo-mix-row--open' : ''}`} onClick={() => setOpenSub(openSub === r.sub ? null : r.sub)} title="点一下展开：在办、待做、最近完成的任务">
                        <td><strong>{openSub === r.sub ? '▾' : '▸'} {r.sub}</strong><div className="nb-muted ceo-sub-hint">{SUB_HINT[r.sub] ?? ''}</div></td>
                        <td className="ceo-hours-cell">
                          <div className="ceo-bar"><div className="ceo-bar-fill ceo-bar-fill--warn" style={{ width: `${barPct(r.hours[mixWindow], max)}%` }} /></div>
                          <span className="oc-mono">{fmtHours(r.hours[mixWindow])}{total > 0 ? `　${share(r.hours[mixWindow], total)}%` : ''}</span>
                        </td>
                        <td className="oc-num">{r.doneIn[mixWindow]}</td>
                        <td className="oc-num">{r.done}</td>
                        <td className="oc-num">{r.inProgress}</td>
                        <td className="oc-num">{r.todo}</td>
                      </tr>
                      {openSub === r.sub && (
                        <tr className="ceo-mix-detail">
                          <td colSpan={6}>
                            <div className="ceo-mix-cols">
                              <MixTaskList title="在办" items={r.tasks.inProgress} total={r.inProgress} empty="现在没有在办的" />
                              <MixTaskList title="待做" items={r.tasks.todo} total={r.todo} empty="没有待做的" />
                              <MixTaskList title="最近完成" items={r.tasks.done} total={r.done} empty="还没有完成的" />
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="nb-muted oc-note">
            工时来自首页「工作量」里“记一笔”和每日打卡：记工时时选的类型就是这里的分类（和 Notion 任务库的 Sub-Catalog 是同一组），每日打卡的时间都算内容运营。
            任务数来自 Notion 的 Sub-Catalog（不含 Epic 和已归档）。{trackingNote(mix.trackingSince)}任务数不等于工作量：一件任务可能 10 分钟也可能 10 小时，看分布和趋势，不要比绝对值。
          </p>
        </div>
      )}

      {data?.configured && (
        <>
          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">D-01</span>决策</h2>
            <SectionError error={data.decisions.error} />
            {decisions.length === 0 && data.decisions.ok ? (
              <div className="empty-state"><p>决策库里还没有决策。让 AI 顾问帮你创建，或直接在 Notion 里新建。</p></div>
            ) : (
              <div className="oc-table-wrap">
                <table className="oc-table ceo-table">
                  <thead><tr><th>决策</th><th>状态</th><th>类型</th><th>置信度</th><th>复盘</th></tr></thead>
                  <tbody>
                    {decisions.map((d) => {
                      const rv = reviewLabel(d);
                      const stale = staleLabel(d);
                      return (
                        <tr key={d.id}>
                          <td>
                            {d.url ? <a href={d.url} target="_blank" rel="noreferrer"><strong>{d.title}</strong></a> : <strong>{d.title}</strong>}
                            {stale && <div className="ceo-warn">{stale}</div>}
                          </td>
                          <td><span className={`nb-badge ceo-tone--${statusTone(d.status)}`}>{d.status ?? '—'}</span></td>
                          <td className="nb-muted">{d.type ?? '—'}</td>
                          <td>{d.confidence ?? '—'}</td>
                          <td className={`ceo-tone--${rv.tone}`}>{rv.text}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="ui-module">
            <div className="ui-module-head">
              <h2 className="ui-module-title"><span className="ui-code">O-02</span>目标与 OKR</h2>
              <div className="ceo-filters">
                {periods.length > 1 && (
                  <select className="nb-input" value={activePeriod ?? ''} onChange={(e) => setPeriod(e.target.value)}>
                    {periods.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                )}
                <label className="oc-check"><input type="checkbox" checked={showExamples} onChange={(e) => setShowExamples(e.target.checked)} /> 显示示例</label>
              </div>
            </div>
            <SectionError error={data.okrs.error} />
            {okr.groups.length === 0 && okr.orphans.length === 0 ? (
              <div className="empty-state"><p>还没有设置目标。参考 Notion 里的「手册·OKR 怎么设」，或让 AI 顾问帮你设这个季度的 OKR。</p></div>
            ) : (
              <div className="ceo-okrs">
                {okr.groups.map((g) => (
                  <div key={g.objective.id} className="ceo-okr">
                    <div className="ceo-okr-head">
                      <strong>{g.objective.isExample && <span className="nb-badge">示例</span>} {g.objective.name}</strong>
                      <span className="nb-muted">{g.objective.period}{g.objective.line ? ` · ${g.objective.line}` : ''}{g.objective.status ? ` · ${g.objective.status}` : ''}</span>
                    </div>
                    <Bar pct={g.progress} tone={progressTone(g.progress, g.objective.status)} />
                    <ul className="ceo-krs">
                      {g.keyResults.length === 0 && <li className="nb-muted">还没有关键结果（KR）</li>}
                      {g.keyResults.map((k) => (
                        <li key={k.id}>
                          <span className="ceo-kr-name">{k.name}</span>
                          <span className="oc-mono nb-muted">{k.current ?? '—'} / {k.target ?? '—'}{k.metric ? `（${k.metric}）` : ''}</span>
                          <Bar pct={k.progress} tone={progressTone(k.progress, k.status)} />
                          <span className="oc-num">{k.progress == null ? '—' : `${clampPct(k.progress)}%`}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {okr.orphans.length > 0 && (
                  <div className="ceo-okr">
                    <div className="ceo-okr-head"><strong>没有挂到目标的 KR</strong></div>
                    <ul className="ceo-krs">{okr.orphans.map((k) => <li key={k.id}><span className="ceo-kr-name">{k.name}</span><Bar pct={k.progress} tone={progressTone(k.progress, k.status)} /><span className="oc-num">{k.progress == null ? '—' : `${clampPct(k.progress)}%`}</span></li>)}</ul>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">M-03</span>营销实验</h2>
            <SectionError error={data.experiments.error} />
            {data.experiments.items.length === 0 && data.experiments.ok ? (
              <div className="empty-state"><p>还没有营销实验。</p></div>
            ) : (
              <div className="oc-table-wrap">
                <table className="oc-table ceo-table">
                  <thead><tr><th>实验</th><th>渠道</th><th>状态</th><th>周期</th><th>数字</th><th>结论</th></tr></thead>
                  <tbody>
                    {data.experiments.items.map((e) => (
                      <tr key={e.id}>
                        <td>{e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.title}</a> : e.title}{e.overdue && <div className="ceo-warn">已过期，还没写结论</div>}</td>
                        <td className="nb-muted">{e.channel ?? '—'}</td>
                        <td><span className="nb-badge">{e.status ?? '—'}</span></td>
                        <td className="oc-mono">{experimentPeriod(e)}</td>
                        <td className="oc-mono nb-muted" title={e.metric}>{experimentSummary(e)}</td>
                        <td>{e.conclusion ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="ui-module">
            <div className="ui-module-head">
              <h2 className="ui-module-title"><span className="ui-code">N-04</span>要点纪要</h2>
              <div className="ceo-filters">
                <select className="nb-input" value={noteFilter} onChange={(e) => setNoteFilter(e.target.value)}>
                  <option value="all">全部类型</option>
                  {NOTE_TYPES.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
                <label className="oc-check"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> 显示已处理和归档的</label>
              </div>
            </div>
            <div className="ceo-note-form">
              <div className="ceo-note-row">
                <input className="nb-input ceo-note-text" placeholder="记一条要点（一句话，写结论，不写过程）" value={form.text} maxLength={200} onChange={(e) => setForm({ ...form, text: e.target.value })} />
                <select className="nb-input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {NOTE_TYPES.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
                <button className="nb-btn nb-btn--primary" disabled={saving || !form.text.trim()} onClick={() => void submit()}>{saving ? '保存中…' : '记下来'}</button>
              </div>
              <div className="ceo-tags">
                {NOTE_TAGS.map((tag) => (
                  <label key={tag} className="ceo-tag">
                    <input type="checkbox" checked={form.tags.includes(tag)} onChange={(e) => setForm({ ...form, tags: e.target.checked ? [...form.tags, tag] : form.tags.filter((x) => x !== tag) })} /> {tag}
                  </label>
                ))}
              </div>
              {formError && <div className="ui-alert ui-alert--error">{formError}</div>}
              <p className="nb-muted oc-note">对 AI 顾问说「记一下……」，也会出现在这里。</p>
            </div>
            <SectionError error={data.notes.error} />
            {notes.length === 0 && data.notes.ok ? (
              <div className="empty-state"><p>{showDone ? '还没有要点。' : '没有未处理的要点。'}</p></div>
            ) : (
              <ul className="ceo-notes">
                {notes.map((n) => (
                  <li key={n.id} className={n.status !== '新' ? 'ceo-note--done' : ''}>
                    <span className="oc-mono ceo-note-date">{n.date ?? '—'}</span>
                    <span className={`nb-badge ceo-tone--${NOTE_TYPE_TONE[n.type ?? ''] ?? 'muted'}`}>{n.type ?? '—'}</span>
                    <span className="ceo-note-body">
                      {n.url ? <a href={n.url} target="_blank" rel="noreferrer">{n.text}</a> : n.text}
                      <span className="nb-muted"> · {n.source ?? '—'}{n.tags.length ? ` · ${n.tags.join('、')}` : ''}</span>
                    </span>
                    <span className="ceo-note-actions">
                      {n.status === '新' && <button className="nb-btn pf-small" onClick={() => void changeStatus(n, '已处理')}>已处理</button>}
                      {n.status !== '归档' && <button className="nb-btn pf-small" onClick={() => void changeStatus(n, '归档')}>归档</button>}
                      {n.status !== '新' && <button className="nb-btn pf-small" onClick={() => void changeStatus(n, '新')}>恢复</button>}
                    </span>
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
