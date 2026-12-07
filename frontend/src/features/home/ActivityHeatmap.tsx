import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import type { WorkLine, WorkLogOverview } from '../../types';
import { LINE_LABEL, TYPE_LABEL, fmtHours } from '../worklog/worklogPresentation';
import { RANGE_LABEL, RANGE_ORDER, WEEKDAY_SHORT, aggregate, buildRange, cellSizeFor, cellTitle, rangeOf, shiftRange, streak, type RangeKind } from './heatmapPresentation';

const REFRESH_MS = 60_000;
const KIND_KEY = 'opc.heatmap.kind';

function loadKind(): RangeKind {
  try {
    const v = window.localStorage.getItem(KIND_KEY);
    return RANGE_ORDER.includes(v as RangeKind) ? (v as RangeKind) : 'quarter';
  } catch {
    return 'quarter';
  }
}
const lineLabel = (l: WorkLine) => LINE_LABEL[l];

/** 工作记录热力图：每一格是一天，颜色越深当天记的工时越多（来自「工时记录」，每日打卡也算）。点一格看那天做了什么。 */
export default function ActivityHeatmap() {
  const [data, setData] = useState<WorkLogOverview | null>(null);
  const [error, setError] = useState('');
  const [kind, setKindState] = useState<RangeKind>(loadKind);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.getWorkLog(400));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  const today = data?.today ?? '';
  const stats = useMemo(() => aggregate(data?.entries ?? []), [data]);
  const base = today || new Date().toLocaleDateString('sv-SE');
  const range = rangeOf(kind, anchor ?? base);
  const firstDate = useMemo(() => (data?.entries ?? []).reduce<string | null>((m, e) => (m == null || e.date < m ? e.date : m), null), [data]);
  const earliestStart = rangeOf(kind, firstDate ?? base).start;
  const grid = useMemo(() => buildRange(range, stats, base), [range.start, range.end, stats, base]); // eslint-disable-line react-hooks/exhaustive-deps
  const size = cellSizeFor(grid.weeks.length);
  const showNumbers = size >= 34;
  const setKind = (k: RangeKind) => {
    setKindState(k);
    try { window.localStorage.setItem(KIND_KEY, k); } catch { /* 隐私模式：只在内存里记 */ }
  };
  const run = today ? streak(stats, today) : 0;
  const dayEntries = selected ? (data?.entries ?? []).filter((e) => e.date === selected) : [];

  return (
    <section className="ui-module hm" aria-label="工作记录热力图">
      <div className="ui-module-head">
        <h2 className="ui-module-title"><span className="ui-code">W-02</span>工作记录热力图</h2>
        <div className="hm-controls">
          <div className="hm-kinds" role="group" aria-label="时间跨度">
            {RANGE_ORDER.map((k) => (
              <button key={k} className={`nb-btn pf-small${kind === k ? ' nb-btn--primary' : ''}`} onClick={() => { setKind(k); }} aria-pressed={kind === k}>{RANGE_LABEL[k]}</button>
            ))}
          </div>
          <div className="hm-year">
            <button className="nb-btn pf-small" onClick={() => setAnchor(shiftRange(range, -1).start)} disabled={range.start <= earliestStart} aria-label="上一个时间段">‹</button>
            <strong>{range.label}</strong>
            <button className="nb-btn pf-small" onClick={() => setAnchor(shiftRange(range, 1).start)} disabled={range.end >= base} aria-label="下一个时间段">›</button>
            {range.end < base && <button className="nb-btn pf-small" onClick={() => setAnchor(null)}>回到现在</button>}
          </div>
        </div>
      </div>
      {error && <div className="ui-alert ui-alert--warn">读取工时记录失败：{error}</div>}

      <div className="hm-tiles">
        <div className="hm-tile"><strong>{fmtHours(grid.totals.hours)}</strong><span>这段时间的累计工时</span></div>
        <div className="hm-tile"><strong>{grid.totals.days}</strong><span>有记录的天数</span></div>
        <div className="hm-tile"><strong>{run}</strong><span>连续记录（天）</span></div>
        <div className="hm-tile"><strong>{grid.totals.best ? fmtHours(grid.totals.best.hours) : '—'}</strong><span>{grid.totals.best ? `最忙的一天 ${grid.totals.best.date.slice(5)}` : '最忙的一天'}</span></div>
      </div>

      <div className="hm-scroll">
        <div className="hm-wrap" style={{ ['--hm-cell' as string]: `${size}px` }}>
          <div className="hm-months" style={{ gridTemplateColumns: `repeat(${grid.weeks.length}, var(--hm-cell))` }} aria-hidden="true">
            {grid.monthLabels.map((m) => <span key={m.col} style={{ gridColumn: `${m.col + 1} / span ${showNumbers ? 2 : 3}` }}>{m.label}</span>)}
          </div>
          <div className="hm-body">
            <div className="hm-weekdays" aria-hidden="true">{WEEKDAY_SHORT.map((d, i) => <span key={d}>{i % 2 === 0 ? d : ''}</span>)}</div>
            <div className="hm-grid" role="grid" aria-label={`${range.label}每天的工时`}>
              {grid.weeks.flatMap((week, c) =>
                week.map((cell, r) =>
                  cell ? (
                    <button
                      key={cell.date}
                      type="button"
                      className={`hm-cell hm-cell--${cell.level}${cell.future ? ' hm-cell--future' : ''}${cell.today ? ' hm-cell--today' : ''}${selected === cell.date ? ' hm-cell--selected' : ''}`}
                      style={{ gridColumn: c + 1, gridRow: r + 1 }}
                      title={cellTitle(cell, lineLabel, stats.get(cell.date))}
                      aria-label={cellTitle(cell, lineLabel, stats.get(cell.date))}
                      onClick={() => setSelected(selected === cell.date ? null : cell.date)}
                    >
                      {showNumbers ? Number(cell.date.slice(8)) : null}
                    </button>
                  ) : (
                    <span key={`blank-${c}-${r}`} className="hm-blank" style={{ gridColumn: c + 1, gridRow: r + 1 }} />
                  ),
                ),
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="hm-foot">
        <span className="nb-muted">{firstDate ? `从 ${firstDate} 开始有工时记录` : '还没有工时记录'} · 点一格看那天做了什么</span>
        <span className="hm-legend" aria-hidden="true">少{[0, 1, 2, 3, 4].map((l) => <i key={l} className={`hm-cell hm-cell--${l}`} />)}多</span>
      </div>

      {selected && (
        <div className="hm-day">
          <strong>{selected} 周{WEEKDAY_SHORT[(new Date(`${selected}T12:00:00`).getDay() + 6) % 7]}</strong>
          {dayEntries.length === 0 ? <span className="nb-muted">　这天没有记录。</span> : (
            <ul>
              {dayEntries.map((en) => (
                <li key={en.id}>
                  <span className="oc-mono">{fmtHours(en.hours)}</span>
                  <span className="nb-badge">{LINE_LABEL[en.line]}</span>
                  <span>{en.note || TYPE_LABEL[en.type]}</span>
                  <span className="nb-muted">{TYPE_LABEL[en.type]}{en.source === 'checkin' ? ' · 每日打卡' : en.source === 'agent' ? ' · 来自 AI 助手' : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
