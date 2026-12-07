import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import type { WorkEntry, WorkLine, WorkLogOverview, WorkType } from '../../types';
import { usePlan } from '../products/usePlan';
import { planTotal } from '../products/weeklyPlan';
import {
  LINE_LABEL,
  LINE_ORDER,
  TYPE_LABEL,
  TYPE_ORDER,
  boardInsights,
  budgetRows,
  defaultEntryDate,
  dailySeries,
  fmtHours,
  weekStartKey,
  weekSummary,
} from './worklogPresentation';

const QUICK_HOURS = [0.5, 1, 2, 3, 4];

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function WorkloadBoard() {
  const [data, setData] = useState<WorkLogOverview | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ date: defaultEntryDate(), line: 'content' as WorkLine, type: '产品研发' as WorkType, hours: '', note: '', outcome: '' });
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<{ id: number; date: string; line: WorkLine; type: WorkType; hours: string; note: string; outcome: string } | null>(null);
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const { plan } = usePlan();

  const load = useCallback(async () => {
    try {
      setData(await api.getWorkLog(60));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api.addWorkEntry({ date: form.date, line: form.line, type: form.type, hours: Number(form.hours), note: form.note, outcome: form.outcome || undefined });
      setForm((f) => ({ ...f, date: defaultEntryDate(), hours: '', note: '', outcome: '' }));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (en: WorkEntry) => {
    setEditError('');
    setEditing({ id: en.id, date: en.date, line: en.line, type: en.type, hours: String(en.hours), note: en.note, outcome: en.outcome ?? '' });
  };

  const saveEdit = async () => {
    if (!editing) return;
    setEditSaving(true);
    setEditError('');
    try {
      await api.updateWorkEntry(editing.id, { date: editing.date, line: editing.line, type: editing.type, hours: Number(editing.hours), note: editing.note, outcome: editing.outcome });
      setEditing(null);
      await load();
    } catch (err) {
      setEditError((err as Error).message);
    } finally {
      setEditSaving(false);
    }
  };

  const remove = async (e: WorkEntry) => {
    if (!window.confirm(`删除这条记录？\n${e.date} · ${LINE_LABEL[e.line]} · ${fmtHours(e.hours)}${e.note ? ` · ${e.note}` : ''}`)) return;
    try {
      await api.deleteWorkEntry(e.id);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const entries = data?.entries ?? [];
  const today = data?.today ?? todayLocal();
  const start = weekStartKey(today);
  const rows = useMemo(() => budgetRows(entries, plan, start, today), [entries, plan, start, today]);
  const summary = useMemo(() => weekSummary(entries, today), [entries, today]);
  const days = useMemo(() => dailySeries(entries, 14, today), [entries, today]);
  const maxDay = Math.max(4, ...days.map((d) => d.total));
  const weeklyTotal = planTotal(plan);
  const insights = boardInsights(rows, summary);
  const recent = showAll ? entries : entries.slice(0, 6);
  const canSave = form.hours.trim() !== '' && Number(form.hours) > 0 && !saving;

  return (
    <section className="ui-module wl-board" aria-label="工作量">
      <div className="ui-module-head">
        <h2 className="ui-module-title"><span className="ui-code">W-01</span>工作量 · 本周时间预算</h2>
        <button className="nb-btn nb-btn--primary pf-small" onClick={() => setOpen((v) => !v)}>{open ? '收起' : '＋ 记一笔'}</button>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}

      {open && (
        <form className="wl-form" onSubmit={(ev) => { ev.preventDefault(); if (canSave) void save(); }}>
          <label>日期<input type="date" value={form.date} max={today} onChange={(ev) => setForm({ ...form, date: ev.target.value })} />
            {form.date !== today && <span className="wl-date-hint">不是今天，请确认</span>}
          </label>
          <label>产品线
            <select value={form.line} onChange={(ev) => setForm({ ...form, line: ev.target.value as WorkLine })}>
              {LINE_ORDER.map((l) => <option key={l} value={l}>{LINE_LABEL[l]}</option>)}
            </select>
          </label>
          <label>类型
            <select value={form.type} onChange={(ev) => setForm({ ...form, type: ev.target.value as WorkType })}>
              {TYPE_ORDER.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
            </select>
          </label>
          <label className="wl-hours">时长（小时）
            <input type="number" min="0.25" max="16" step="0.25" value={form.hours} onChange={(ev) => setForm({ ...form, hours: ev.target.value })} placeholder="如 2.5" autoFocus />
          </label>
          <div className="wl-quick" aria-label="快捷时长">
            {QUICK_HOURS.map((h) => <button type="button" key={h} className="nb-chip" onClick={() => setForm({ ...form, hours: String(h) })}>{h}h</button>)}
          </div>
          <label className="wl-wide">做了什么<input type="text" maxLength={160} value={form.note} onChange={(ev) => setForm({ ...form, note: ev.target.value })} placeholder="如：给示例产品加订阅页" /></label>
          <label className="wl-wide">有没有可验证的结果（可选）<input type="text" maxLength={160} value={form.outcome} onChange={(ev) => setForm({ ...form, outcome: ev.target.value })} placeholder="如：公众号文章发布成功" /></label>
          <button className="nb-btn nb-btn--primary" type="submit" disabled={!canSave}>{saving ? '保存中…' : '记录'}</button>
        </form>
      )}

      <div className="wl-chips">
        <div className="wl-chip"><span>本周已投入</span><strong>{fmtHours(summary.thisWeek)}</strong><em>/ 计划 {fmtHours(weeklyTotal)}</em></div>
        <div className="wl-chip"><span>今天</span><strong>{fmtHours(summary.todayHours)}</strong></div>
        <div className="wl-chip"><span>上周合计</span><strong>{fmtHours(summary.lastWeek)}</strong></div>
        <div className="wl-chip"><span>本周有记录的天数</span><strong>{summary.daysLogged} / 7</strong></div>
      </div>

      {insights.length > 0 && (
        <ul className="wl-insights">{insights.map((t) => <li key={t}>{t}</li>)}</ul>
      )}

      <div className="wl-grid">
        <div>
          <h3 className="wl-sub">本周：实际 vs 计划（周一开始）</h3>
          <div className="wl-budget">
            {rows.map((r) => {
              const scale = Math.max(r.planned, r.actual, 1);
              return (
                <div key={r.bucket} className="wl-budget-row">
                  <div className="wl-budget-head">
                    <span className="wl-budget-label">{r.label}</span>
                    <span className="wl-budget-num">{fmtHours(r.actual)} / {r.planned > 0 ? fmtHours(r.planned) : '—'}{r.ratio != null ? `（${Math.round(r.ratio * 100)}%）` : ''}</span>
                  </div>
                  <div className="wl-track" role="img" aria-label={`${r.label} 已投入 ${fmtHours(r.actual)}，计划 ${fmtHours(r.planned)}`}>
                    <span className={`wl-fill wl-fill--${r.tone}`} style={{ width: `${(r.actual / scale) * 100}%` }} />
                    {r.planned > 0 && <span className="wl-mark" style={{ left: `${(r.planned / scale) * 100}%` }} title={`计划 ${fmtHours(r.planned)}`} />}
                  </div>
                  {r.hint && <div className={`wl-hint wl-hint--${r.tone}`}>{r.hint}</div>}
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <h3 className="wl-sub">最近 14 天每天投入（小时）</h3>
          <div className="wl-days" role="img" aria-label="最近 14 天每日投入">
            {days.map((d) => (
              <div key={d.date} className="wl-day" title={`${d.date}：${fmtHours(d.total)}\n${LINE_ORDER.filter((l) => d.byLine[l] > 0).map((l) => `${LINE_LABEL[l]} ${fmtHours(d.byLine[l])}`).join('\n')}`}>
                <span className="wl-day-num">{d.total > 0 ? fmtHours(d.total).replace('h', '') : ''}</span>
                <div className="wl-stack" style={{ height: `${(d.total / maxDay) * 100}%` }}>
                  {LINE_ORDER.filter((l) => d.byLine[l] > 0).map((l) => <span key={l} className={`wl-seg wl-seg--${l}`} style={{ flexGrow: d.byLine[l] }} />)}
                </div>
                <span className="wl-day-label">{d.label}</span>
              </div>
            ))}
          </div>
          <div className="wl-legend">
            {LINE_ORDER.map((l) => <span key={l}><i className={`wl-seg wl-seg--${l}`} />{LINE_LABEL[l]}</span>)}
          </div>
        </div>
      </div>

      <h3 className="wl-sub">最近的记录</h3>
      {entries.length === 0 ? (
        <div className="empty-state"><p>还没有记录。点右上角“＋ 记一笔”，把今天花的时间记下来。</p></div>
      ) : (
        <>
          <ul className="wl-list">
            {recent.map((en) => (editing?.id === en.id ? (
              <li key={en.id} className="wl-editing">
                <form className="wl-edit-form" onSubmit={(ev) => { ev.preventDefault(); void saveEdit(); }}>
                  <label>日期<input type="date" value={editing.date} max={today} onChange={(ev) => setEditing({ ...editing, date: ev.target.value })} /></label>
                  <label>产品线
                    <select value={editing.line} onChange={(ev) => setEditing({ ...editing, line: ev.target.value as WorkLine })}>
                      {LINE_ORDER.map((l) => <option key={l} value={l}>{LINE_LABEL[l]}</option>)}
                    </select>
                  </label>
                  <label>类型
                    <select value={editing.type} onChange={(ev) => setEditing({ ...editing, type: ev.target.value as WorkType })}>
                      {TYPE_ORDER.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                    </select>
                  </label>
                  <label className="wl-hours">时长（小时）<input type="number" min="0.25" max="16" step="0.25" value={editing.hours} onChange={(ev) => setEditing({ ...editing, hours: ev.target.value })} /></label>
                  <label className="wl-wide">做了什么<input type="text" maxLength={160} value={editing.note} onChange={(ev) => setEditing({ ...editing, note: ev.target.value })} /></label>
                  <label className="wl-wide">可验证的结果（可选）<input type="text" maxLength={160} value={editing.outcome} onChange={(ev) => setEditing({ ...editing, outcome: ev.target.value })} /></label>
                  <div className="wl-edit-actions">
                    <button className="nb-btn nb-btn--primary pf-small" type="submit" disabled={editSaving || editing.hours.trim() === ''}>{editSaving ? '保存中…' : '保存修改'}</button>
                    <button className="nb-btn pf-small" type="button" onClick={() => setEditing(null)} disabled={editSaving}>取消</button>
                  </div>
                  {editError && <div className="mt-form-error">{editError}</div>}
                </form>
              </li>
            ) : (
              <li key={en.id}>
                <span className="oc-mono wl-date">{en.date.slice(5)}</span>
                <span className={`nb-badge wl-line wl-line--${en.line}`}>{LINE_LABEL[en.line]}</span>
                <span className="wl-main">
                  <strong>{en.note || TYPE_LABEL[en.type]}</strong>
                  <span className="nb-muted">{TYPE_LABEL[en.type]}{en.source === 'agent' ? ' · 来自 AI 助手' : en.source === 'checkin' ? ' · 来自每日打卡' : ''}{en.outcome ? ` · 结果：${en.outcome}` : ''}</span>
                </span>
                <span className="wl-h">{fmtHours(en.hours)}</span>
                {en.source === 'checkin'
                  ? <span className="wl-edit wl-edit--off" title="来自每日打卡：请在“每日打卡”页取消勾选或修改时长">·</span>
                  : <button className="wl-edit" onClick={() => startEdit(en)} aria-label={`编辑 ${en.date} ${en.note || TYPE_LABEL[en.type]}`} title="编辑（改日期、时长、产品线、备注）">✎</button>}
                <button className="wl-del" onClick={() => void remove(en)} aria-label="删除这条记录" title="删除">×</button>
              </li>
            )))}
          </ul>
          {entries.length > 6 && <button className="nb-btn pf-small" onClick={() => setShowAll((v) => !v)}>{showAll ? '收起' : `展开全部 ${entries.length} 条`}</button>}
        </>
      )}
      <p className="nb-muted oc-note">计划小时数来自「产品管理」页的每周时间计划（可在那里调整）；记录只保存在本机，可随时删除。</p>
    </section>
  );
}
