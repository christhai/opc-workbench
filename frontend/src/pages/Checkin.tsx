import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { CheckinOverview } from '../types';
import { LINE_LABEL, TYPE_LABEL } from '../features/worklog/worklogPresentation';
import { addDaysKey, dateTitle, heatTone, minutesLabel, progressText, recordedText } from '../features/checkin/checkinPresentation';

export default function CheckinPage() {
  const [data, setData] = useState<CheckinOverview | null>(null);
  const [date, setDate] = useState<string | undefined>(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (d?: string) => {
    try {
      setData(await api.getCheckin(d));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load(date);
  }, [date, load]);

  const toggle = async (id: string, checked: boolean) => {
    if (!data) return;
    setBusy(id);
    try {
      setData(await api.toggleCheckin(data.date, id, checked));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const setMinutes = async (id: string, minutes: number) => {
    if (!data) return;
    setBusy(id);
    try {
      setData(await api.setCheckinMinutes(id, minutes, data.date));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const today = data?.today ?? '';
  const isToday = data ? data.date === data.today : true;
  const pct = data && data.total > 0 ? (data.done / data.total) * 100 : 0;

  return (
    <div className="ui-page oc-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">T-03 · CHECK-IN</div>
          <h1>每日打卡</h1>
          <p className="nb-muted oc-sub">每天固定要做的事。勾选后会自动把时间记进「工作量」（默认每项半小时，可在右侧改）；取消勾选会撤销这条记录。</p>
        </div>
        <Link to="/" className="nb-btn">查看本周工作量</Link>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}

      {data && (
        <>
          <div className="ck-daybar">
            <button className="nb-btn pf-small" onClick={() => setDate(addDaysKey(data.date, -1))} aria-label="前一天">‹ 前一天</button>
            <strong className="ck-date">{dateTitle(data.date, today)}</strong>
            <button className="nb-btn pf-small" onClick={() => setDate(addDaysKey(data.date, 1))} disabled={isToday} aria-label="后一天">后一天 ›</button>
            {!isToday && <button className="nb-btn nb-btn--primary pf-small" onClick={() => setDate(undefined)}>回到今天</button>}
          </div>

          <div className="ui-module">
            <div className="ck-progress-head">
              <h2 className="ui-module-title"><span className="ui-code">C-01</span>{isToday ? '今天要做的事' : '补打卡'}</h2>
              <span className={`nb-badge ${data.done === data.total && data.total > 0 ? 'ck-done' : ''}`}>{progressText(data.done, data.total, data.recordedMinutes)}</span>
            </div>
            <div className="ck-bar" role="progressbar" aria-valuemin={0} aria-valuemax={data.total} aria-valuenow={data.done}>
              <span style={{ width: `${pct}%` }} />
            </div>

            <ul className="ck-list">
              {data.items.map((it) => (
                <li key={it.id} className={it.checked ? 'ck-item ck-item--done' : 'ck-item'}>
                  <button
                    className="ck-box"
                    role="checkbox"
                    aria-checked={it.checked}
                    aria-label={`${it.label}：${it.checked ? '已完成，点击撤销' : '点击完成'}`}
                    onClick={() => void toggle(it.id, !it.checked)}
                    disabled={busy === it.id}
                  >
                    {it.checked ? '✓' : ''}
                  </button>
                  <div className="ck-main">
                    <strong>{it.label}</strong>
                    <span className="nb-muted">{it.hint}</span>
                    <span className="ck-tags">
                      <span className={`nb-badge wl-line wl-line--${it.line}`}>{LINE_LABEL[it.line]}</span>
                      <span className="nb-badge">{TYPE_LABEL[it.type]}</span>
                      {it.automated && <span className="nb-badge">自动化</span>}
                      {it.checked && <span className="ck-recorded">{recordedText(it)}</span>}
                    </span>
                  </div>
                  <label className="ck-min">
                    <span>计入</span>
                    <select value={it.minutes} onChange={(ev) => void setMinutes(it.id, Number(ev.target.value))} disabled={busy === it.id} aria-label={`${it.label} 计入时长`}>
                      {data.minuteChoices.map((m) => <option key={m} value={m}>{minutesLabel(m)}</option>)}
                    </select>
                  </label>
                </li>
              ))}
            </ul>
            <p className="nb-muted oc-note">勾选 = 完成并记入时长；选“不计时”则只打卡、不记工作量。改时长会同步改已勾选的那条记录。</p>
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">H-02</span>最近 14 天</h2>
            <div className="ck-heat" role="img" aria-label="最近 14 天打卡完成情况">
              {data.history.map((h) => (
                <button key={h.date} className={`ck-cell ck-cell--${heatTone(h.done, h.total)}${h.date === data.date ? ' ck-cell--sel' : ''}`} title={`${h.date}：${h.done}/${h.total}`} onClick={() => setDate(h.date === data.today ? undefined : h.date)}>
                  <span>{Number(h.date.slice(8, 10))}</span>
                  <em>{h.done}/{h.total}</em>
                </button>
              ))}
            </div>
            <p className="nb-muted oc-note">连续全部完成 {data.fullStreak} 天。点某一天可以查看或补打卡（最多补最近 60 天）。</p>
          </div>
        </>
      )}

      {!data && !error && <div className="empty-state"><p>正在读取…</p></div>}
    </div>
  );
}
