import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { IncomeChannel, IncomeOverview, IncomeSourceId } from '../types';
import { formatAgo } from '../lib/format';

const SOURCE_COLOR: Record<IncomeSourceId, string> = { zsxq: '#111111', wechat: '#ff5a1f' };

const money = (n: number) => `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

function Delta({ pct }: { pct: number | null }) {
  if (pct == null) return <span className="fin-delta fin-delta--none">无上月对比</span>;
  const cls = pct > 0 ? 'good' : pct < 0 ? 'bad' : 'flat';
  return <span className={`fin-delta fin-delta--${cls}`}>{pct > 0 ? '↑' : pct < 0 ? '↓' : ''}{Math.abs(pct)}% 较上月</span>;
}

function Chip({ label, value, hint }: { label: string; value: string; hint?: React.ReactNode }) {
  return (
    <div className="oc-chip oc-chip--ok">
      <span className="oc-chip-label">{label}</span>
      <strong className="oc-chip-value">{value}</strong>
      {hint}
    </div>
  );
}

function MonthlyChart({ data }: { data: IncomeOverview }) {
  const width = 760;
  const height = 190;
  const pad = { l: 8, r: 8, t: 8, b: 24 };
  const max = Math.max(1, ...data.monthlyTotal);
  const slot = (width - pad.l - pad.r) / data.months.length;
  const barW = Math.max(4, slot * 0.62);
  const y = (v: number) => ((height - pad.t - pad.b) * v) / max;
  return (
    <>
      <div className="fin-legend">
        {data.channels.map((c) => <span key={c.source}><i style={{ background: SOURCE_COLOR[c.source] }} />{c.label}</span>)}
      </div>
      <svg className="fin-chart" viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label="近 18 个月收入">
        {data.months.map((m, i) => {
          let base = height - pad.b;
          const x = pad.l + i * slot + (slot - barW) / 2;
          return (
            <g key={m}>
              <title>{`${m}：${money(data.monthlyTotal[i])}`}</title>
              {data.channels.map((c) => {
                const h = y(data.monthly[c.source][i]);
                base -= h;
                return h > 0 ? <rect key={c.source} x={x} y={base} width={barW} height={h} fill={SOURCE_COLOR[c.source]} stroke="#111111" strokeWidth="1" /> : null;
              })}
              {i % 3 === 0 && <text x={x + barW / 2} y={height - 8} fontSize="10" textAnchor="middle" fill="#111111">{m.slice(2)}</text>}
            </g>
          );
        })}
        <line x1={pad.l} x2={width - pad.r} y1={height - pad.b} y2={height - pad.b} stroke="#111111" strokeWidth="1.5" />
      </svg>
    </>
  );
}

function ChannelCard({ c }: { c: IncomeChannel }) {
  const maxBreak = Math.max(1, ...c.breakdownThisYear.map((b) => b.amount));
  const staleDays = c.fetchedAt ? (Date.now() - Date.parse(c.fetchedAt)) / 86_400_000 : null;
  return (
    <div className="ui-module">
      <h2 className="ui-module-title"><i className="fin-dot" style={{ background: SOURCE_COLOR[c.source] }} />{c.label}</h2>
      <div className="fin-channel-main"><strong>{money(c.thisMonth)}</strong><span className="nb-muted">本月</span><Delta pct={c.momPct} /></div>
      <dl className="fin-kv">
        <div><dt>今年</dt><dd>{money(c.thisYear)}</dd></div>
        <div><dt>去年同期</dt><dd>{money(c.lastYearSamePeriod)}</dd></div>
        <div><dt>上月</dt><dd>{money(c.lastMonth)}</dd></div>
        <div><dt>累计</dt><dd>{money(c.total)}</dd></div>
        <div><dt>最高月份</dt><dd>{c.bestMonth ? `${c.bestMonth.month} · ${money(c.bestMonth.amount)}` : '—'}</dd></div>
      </dl>
      {c.breakdownThisYear.length > 0 && (
        <div className="fin-breakdown">
          {c.breakdownThisYear.map((b) => (
            <div key={b.kind} className="fin-break-row">
              <span>{b.label}</span>
              <span className="fin-break-bar"><span style={{ width: `${(b.amount / maxBreak) * 100}%`, background: SOURCE_COLOR[c.source] }} /></span>
              <span>{money(b.amount)}</span>
            </div>
          ))}
        </div>
      )}
      {c.error ? (
        <p className="fin-fresh fin-fresh--bad">最近一次读取失败：{c.error}</p>
      ) : (
        <p className={`fin-fresh${staleDays != null && staleDays > 3 ? ' fin-fresh--warn' : ''}`}>
          {c.fetchedAt ? `数据读取于 ${formatAgo(Date.parse(c.fetchedAt))}` : '还没有成功读取过'}
        </p>
      )}
    </div>
  );
}

export default function IncomePage() {
  const [data, setData] = useState<IncomeOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      setData(await api.getIncomeOverview(refresh));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="ui-page finance-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">I-08 · INCOME</div>
          <h1 className="finance-page-title">收入变现</h1>
          <p className="nb-muted" style={{ fontSize: 13 }}>只读视图 · 金额来自你自己的后台汇总，本机只保存按天或按结算期汇总的金额，不保存订单和账户信息。</p>
        </div>
        <button className="nb-btn" onClick={() => void load(true)} disabled={loading}>{loading ? '读取中…' : '重新读取'}</button>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {!data && loading && <div className="finance-loading">正在读取收入数据…</div>}

      {data && !data.hasData && (
        <div className="finance-empty">
          <h2>还没有收入数据</h2>
          <p>
            收入通过本机已登录的 Chrome 会话读取聚合金额（知识星球付费社群、公众号流量主结算）。
            在 <code>backend/.env.local</code> 设置 <code>WORKBENCH_CDP_URL</code>（例如 http://127.0.0.1:9222）和
            <code> ZSXQ_GROUP_ID</code> 后重启，再点右上角「重新读取」。未配置时不会打开 Chrome，也不会访问任何会话。
          </p>
          {data.channels.some((c) => c.error) && (
            <ul>{data.channels.filter((c) => c.error).map((c) => <li key={c.source}>{c.label}：{c.error}</li>)}</ul>
          )}
        </div>
      )}

      {data?.hasData && (
        <>
          <div className="oc-chips" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
            <Chip label="本月到现在" value={money(data.totals.thisMonth)} hint={<Delta pct={data.totals.momPct} />} />
            <Chip label="上月" value={money(data.totals.lastMonth)} />
            <Chip label="今年累计" value={money(data.totals.thisYear)} hint={<span className="nb-muted" style={{ fontSize: 12 }}>去年同期 {money(data.totals.lastYearSamePeriod)}</span>} />
            <Chip label="历史累计" value={money(data.totals.total)} />
          </div>

          {data.insights.length > 0 && (
            <div className="ui-module mt-4">
              <h2 className="ui-module-title"><span className="ui-code">I-01</span>要点</h2>
              <ul className="fin-defs">{data.insights.map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
          )}

          <div className="ui-module mt-4">
            <h2 className="ui-module-title"><span className="ui-code">I-02</span>近 {data.months.length} 个月收入</h2>
            <MonthlyChart data={data} />
          </div>

          <div className="fin-channels mt-4">{data.channels.map((c) => <ChannelCard key={c.source} c={c} />)}</div>

          {data.years.length > 0 && (
            <div className="ui-module mt-4">
              <h2 className="ui-module-title"><span className="ui-code">I-03</span>按年汇总</h2>
              <table className="oc-table fin-years">
                <thead><tr><th>年份</th>{data.channels.map((c) => <th key={c.source}>{c.label}</th>)}<th>合计</th></tr></thead>
                <tbody>
                  {data.years.map((y) => (
                    <tr key={y.year}><td>{y.year}</td>{data.channels.map((c) => <td key={c.source} className="oc-num">{money(y[c.source])}</td>)}<td className="oc-num"><strong>{money(y.total)}</strong></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
