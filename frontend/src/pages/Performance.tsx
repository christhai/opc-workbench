import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { ContentArticle, ContentOverview } from '../types';
import { sparkPoints } from '../features/products/metricsPresentation';
import {
  TIER_TEXT,
  confidenceText,
  contentInsights,
  filterArticles,
  fmtReaders,
  sortArticles,
  sourceHint,
  type ArticleFilter,
  type PeriodFilter,
  type SortKey,
} from '../features/content/contentPresentation';

const KIND_OPTIONS: Array<{ key: ArticleFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'hit', label: '只看爆款' },
  { key: 'cron', label: '出自定时任务' },
  { key: 'unknown', label: '未识别来源' },
];
const PERIOD_OPTIONS: Array<{ key: PeriodFilter; label: string }> = [
  { key: 0, label: '全部时间' },
  { key: 90, label: '近 90 天' },
  { key: 30, label: '近 30 天' },
];

function Spark({ values }: { values: number[] }) {
  if (values.length < 2 || values.every((v) => v === 0)) return <span className="nb-muted">—</span>;
  return (
    <svg className="cp-spark" viewBox="0 0 90 24" width="90" height="24" role="img" aria-label="近 30 天每日阅读趋势">
      <polyline points={sparkPoints(values, 90, 24, 2)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export default function PerformancePage() {
  const [data, setData] = useState<ContentOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState<ArticleFilter>('all');
  const [period, setPeriod] = useState<PeriodFilter>(0);
  const [sort, setSort] = useState<SortKey>('readers');
  const [saving, setSaving] = useState<number | null>(null);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      setData(await api.getContentOverview(refresh));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setSource = async (a: ContentArticle, value: string) => {
    setSaving(a.msgId);
    try {
      await api.setArticleSource(a.msgId, a.itemIdx, value === '' ? null : value);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(null);
    }
  };

  const rows = useMemo(() => (data ? sortArticles(filterArticles(data.articles, { kind, period }), sort) : []), [data, kind, period, sort]);
  const insights = useMemo(() => (data ? contentInsights(data) : []), [data]);
  const maxReaders = data ? Math.max(1, ...data.articles.map((a) => a.readUv)) : 1;

  return (
    <div className="ui-page oc-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">C-04 · CONTENT PERFORMANCE</div>
          <h1>内容表现</h1>
          <p className="nb-muted oc-sub">公众号每篇文章的阅读人数（来自后台“内容分析”）· 哪些是爆款 · 是哪个 OpenClaw 定时任务写的初稿。</p>
        </div>
        <div className="oc-filters">
          <button className="nb-btn nb-btn--primary" onClick={() => void load(true)} disabled={loading}>{loading ? '读取中…' : '重新读取公众号后台'}</button>
        </div>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {data && !data.source.ok && <div className="ui-alert ui-alert--warn">{data.source.error}。{data.fetchedAt ? `下面显示的是 ${new Date(data.fetchedAt).toLocaleString('zh-CN')} 读到的数据。` : ''}</div>}
      {data && !data.notion.ok && <div className="ui-alert ui-alert--warn">{data.notion.error}</div>}

      {data && data.articles.length === 0 && !loading && (
        <div className="empty-state"><p>还没有读到文章。请确认 9222 Chrome 里已登录公众号后台，然后点“重新读取公众号后台”。</p></div>
      )}

      {data && data.articles.length > 0 && (
        <>
          <div className="oc-chips">
            <div className="oc-chip"><span className="oc-chip-label">读取到的文章</span><strong className="oc-chip-value">{data.totals.articles}</strong><span className="oc-chip-label">累计阅读人数 {fmtReaders(data.totals.readersTotal)}</span></div>
            <div className="oc-chip oc-chip--ok"><span className="oc-chip-label">爆款</span><strong className="oc-chip-value">{data.totals.hits}</strong><span className="oc-chip-label">阅读人数 ≥ {fmtReaders(data.thresholds.hit)}</span></div>
            <div className="oc-chip"><span className="oc-chip-label">阅读人数中位数</span><strong className="oc-chip-value">{fmtReaders(data.thresholds.median)}</strong><span className="oc-chip-label">{data.thresholds.sample} 篇成熟文章</span></div>
            <div className={`oc-chip ${data.totals.unattributed / data.totals.articles >= 0.5 ? 'oc-chip--warn' : ''}`}><span className="oc-chip-label">已识别来源任务</span><strong className="oc-chip-value">{data.totals.attributed} / {data.totals.articles}</strong><span className="oc-chip-label">{data.totals.unattributed} 篇未识别</span></div>
          </div>
          <p className="nb-muted oc-note">阅读人数 = 发表以来读过这篇的去重读者数；爆款 = 成熟文章（发表满 7 天）中阅读人数 ≥ 中位数的 2 倍，发表不满 7 天的算“观察中”。数据{data.fetchedAt ? `读取于 ${new Date(data.fetchedAt).toLocaleString('zh-CN')}` : ''}，打开页面时数据超过 24 小时才会自动重新读取，也可以手动点右上角按钮（10 分钟内只会读一次）。</p>

          {insights.length > 0 && (
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">!</span>一句话看结论</h2>
              <ul className="cp-insights">{insights.map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
          )}

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">J</span>哪个定时任务写得好</h2>
            <div className="oc-table-wrap">
              <table className="oc-table">
                <thead>
                  <tr><th>来源任务</th><th>篇数</th><th>平均阅读人数</th><th>中位数</th><th>爆款</th><th>最好的一篇</th></tr>
                </thead>
                <tbody>
                  {data.sources.map((s) => (
                    <tr key={s.key}>
                      <td><strong>{s.label}</strong>{s.key === 'unknown' && <div className="nb-muted cp-sub">多半是你自己写的，或没找到对应草稿</div>}{s.jobs.length > 0 && <div className="nb-muted cp-sub">{s.jobs.join(' / ')}</div>}</td>
                      <td>{s.count}{s.matureCount < s.count && <span className="nb-muted cp-sub"> （{s.count - s.matureCount} 篇观察中）</span>}</td>
                      <td>{s.avgReaders != null ? fmtReaders(s.avgReaders) : '—'}{s.matureCount > 0 && s.matureCount < 3 && <span className="nb-muted cp-sub"> 样本少</span>}</td>
                      <td>{s.medianReaders != null ? fmtReaders(s.medianReaders) : '—'}</td>
                      <td>{s.hits > 0 ? <span className="nb-badge cp-tier cp-tier--hit">{s.hits} 篇{s.hitRate != null && s.matureCount >= 3 ? ` · ${s.hitRate}%` : ''}</span> : <span className="nb-muted">0</span>}</td>
                      <td className="cp-best">{s.best ? <><span className="oc-mono">{fmtReaders(s.best.readUv)}</span> {s.best.title}</> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">L</span>文章列表（{rows.length}）</h2>
            <div className="cp-toolbar">
              <div className="cp-seg" role="group" aria-label="筛选">
                {KIND_OPTIONS.map((o) => <button key={o.key} className={`nb-btn pf-small ${kind === o.key ? 'nb-btn--primary' : ''}`} onClick={() => setKind(o.key)}>{o.label}</button>)}
              </div>
              <div className="cp-seg" role="group" aria-label="时间范围">
                {PERIOD_OPTIONS.map((o) => <button key={o.key} className={`nb-btn pf-small ${period === o.key ? 'nb-btn--primary' : ''}`} onClick={() => setPeriod(o.key)}>{o.label}</button>)}
              </div>
              <div className="cp-seg" role="group" aria-label="排序">
                <button className={`nb-btn pf-small ${sort === 'readers' ? 'nb-btn--primary' : ''}`} onClick={() => setSort('readers')}>按阅读人数</button>
                <button className={`nb-btn pf-small ${sort === 'date' ? 'nb-btn--primary' : ''}`} onClick={() => setSort('date')}>按发表时间</button>
              </div>
            </div>
            <div className="oc-table-wrap">
              <table className="oc-table cp-table">
                <thead>
                  <tr><th>阅读人数</th><th>等级</th><th>标题</th><th>发表</th><th>前 3 天</th><th>近 30 天</th><th>来源任务（可改）</th></tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={`${a.msgId}:${a.itemIdx}`}>
                      <td className="cp-readers">
                        <strong>{fmtReaders(a.readUv)}</strong>
                        {a.gained != null && a.gained > 0 && <span className="cp-gain"> +{fmtReaders(a.gained)}</span>}
                        <div className="cp-bar"><span style={{ width: `${(a.readUv / maxReaders) * 100}%` }} /></div>
                      </td>
                      <td><span className={`nb-badge cp-tier cp-tier--${a.tier}`}>{TIER_TEXT[a.tier]}</span></td>
                      <td className="cp-title">{a.link ? <a href={a.link} target="_blank" rel="noreferrer">{a.title}</a> : a.title}</td>
                      <td className="oc-mono">{a.publishDate.slice(5)}<div className="nb-muted cp-sub">{a.ageDays} 天前</div></td>
                      <td>{a.early3 != null ? fmtReaders(a.early3) : <span className="nb-muted">—</span>}</td>
                      <td><Spark values={a.daily} /></td>
                      <td className="cp-source">
                        <select
                          aria-label={`来源任务：${a.title}`}
                          value={a.source.confidence === 'manual' ? a.source.key : ''}
                          disabled={saving === a.msgId}
                          onChange={(e) => void setSource(a, e.target.value)}
                          title={sourceHint(a.source)}
                        >
                          <option value="">{a.source.confidence === 'manual' || a.source.confidence === 'none' ? (a.source.confidence === 'none' ? '未识别（点此指定）' : '自动判断') : `${a.source.label}`}</option>
                          {data.sourceOptions.map((o) => <option key={o.key} value={o.key}>{a.source.confidence === 'manual' ? '' : '指定为：'}{o.label}</option>)}
                        </select>
                        {a.source.confidence !== 'none' && <div className="nb-muted cp-sub" title={sourceHint(a.source)}>{confidenceText(a.source)}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length === 0 && <div className="empty-state"><p>没有符合条件的文章。</p></div>}
          </div>
        </>
      )}
      {!data && !error && <div className="empty-state"><p>正在读取公众号后台…</p></div>}
    </div>
  );
}
