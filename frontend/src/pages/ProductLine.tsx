import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { PipelineOverview, PortfolioOverview, ProjectView } from '../types';
import { CHANNELS, LINES, ROADMAP } from '../features/products/productStrategy';
import { DEFAULT_PLAN, planTotal, rankByHours } from '../features/products/weeklyPlan';
import MetricsPanel from '../features/products/MetricsPanel';
import PlanStepper from '../features/products/PlanStepper';
import ProductLineBlock from '../features/products/ProductLineBlock';
import { usePlan } from '../features/products/usePlan';

const REFRESH_MS = 5 * 60_000;

/** 一条产品线自己的页面：这条线的每周时间计划、经营指标、网站体检、任务和项目。 */
export default function ProductLinePage() {
  const { line: lineParam } = useParams();
  const line = LINES.find((l) => l.id === lineParam);
  const { plan, setPlan } = usePlan();
  const [data, setData] = useState<PortfolioOverview | null>(null);
  const [pipeline, setPipeline] = useState<PipelineOverview | null>(null);
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    const [p, pl, pj] = await Promise.allSettled([api.getPortfolio(refresh), api.getPipeline(), api.getProjects()]);
    if (p.status === 'fulfilled') {
      setData(p.value);
      setError('');
    } else {
      setError((p.reason as Error).message);
    }
    if (pl.status === 'fulfilled') setPipeline(pl.value);
    if (pj.status === 'fulfilled') setProjects(pj.value.projects);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  const rankIds = useMemo(() => rankByHours(plan), [plan]);
  const total = planTotal(plan);
  if (!line) return <Navigate to="/products" replace />;
  const rank = rankIds.indexOf(line.id) + 1;
  const hours = plan[line.id];
  const channels = CHANNELS.filter((c) => c.feeds.includes(line.id));
  const roadmap = ROADMAP.map((ph) => ({ ...ph, items: ph.items.filter((it) => it.line === line.id) })).filter((ph) => ph.items.length > 0);

  return (
    <div className="ui-page oc-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker"><Link to="/products">PR-12 · 产品管理</Link> / {line.short}</div>
          <h1>{line.name}</h1>
          <p className="nb-muted oc-sub">{line.blurb}。只读视图（除了每周计划小时数）· 数据来自 Notion 任务看板、线上网站体检、本地 git、各后台的自动采集。</p>
        </div>
        <button className="nb-btn" onClick={() => void load(true)} disabled={loading}>{loading ? '刷新中…' : '立即刷新'}</button>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {data && !data.notion.ok && <div className="ui-alert ui-alert--warn">{data.notion.error || 'Notion 任务看板暂不可用，下面的任务统计为空。'}</div>}

      <div className="ui-module">
        <div className="oc-module-head">
          <h2 className="ui-module-title"><span className="ui-code">S-01</span>每周时间计划</h2>
          <div className="oc-filters">
            {hours !== DEFAULT_PLAN[line.id] && <span className="nb-badge pf-modified">已调整</span>}
            <button className="nb-btn pf-small" onClick={() => setPlan((p) => ({ ...p, [line.id]: DEFAULT_PLAN[line.id] }))} disabled={hours === DEFAULT_PLAN[line.id]}>恢复默认（{DEFAULT_PLAN[line.id]} 小时）</button>
          </div>
        </div>
        <ul className="pp-rows">
          <li className="pp-row">
            <span className={`pp-rank${rank === 1 ? ' pp-rank--first' : ''}`}>#{rank}</span>
            <div className="pp-name">
              <strong>{line.name}</strong>
              <span className="nb-muted">在 {LINES.length} 条产品线里排第 {rank}（按计划小时数）；占每周总计划 {total} 小时的 {total > 0 ? Math.round((hours / total) * 100) : 0}%。其他产品线的计划在<Link to="/products">产品管理总览</Link>里看。</span>
            </div>
            <PlanStepper planKey={line.id} name={line.name} plan={plan} setPlan={setPlan} />
          </li>
        </ul>
        <p className="nb-muted oc-note">小时数越多，优先级越高；首页的「工作量」会拿它和你的实际投入对比。</p>
      </div>

      <MetricsPanel order={[line.id]} />

      {data && (
        <div className="ui-module pf-line">
          <div className="oc-module-head">
            <h2 className="ui-module-title"><span className="ui-code">T-02</span>项目、网站和任务</h2>
            <span className="nb-badge">计划 {hours} 小时/周</span>
          </div>
          <ProductLineBlock line={line} data={data} pipeline={pipeline} projects={projects} setProjects={setProjects} />
        </div>
      )}

      {channels.length > 0 && (
        <div className="ui-module">
          <h2 className="ui-module-title"><span className="ui-code">C-03</span>给这条产品线引流的渠道</h2>
          <ul className="oc-list">
            {channels.map((c) => (
              <li key={c.id}><span className="oc-list-name"><strong>{c.name}</strong></span><span className="nb-muted">{c.note}</span></li>
            ))}
          </ul>
          <p className="nb-muted oc-note">各渠道最近 14 天的发布情况在<Link to="/products">产品管理总览</Link>的“引流渠道”表里。</p>
        </div>
      )}

      {roadmap.length > 0 && (
        <div className="ui-module">
          <h2 className="ui-module-title"><span className="ui-code">R-04</span>这条产品线的建议节奏</h2>
          <div className="pf-roadmap">
            {roadmap.map((ph) => (
              <div key={ph.title} className="pf-phase">
                <div className="pf-phase-head"><strong>{ph.title}</strong><span className="nb-badge">{ph.when}</span></div>
                <ul>{ph.items.map((it) => <li key={it.text}><span>{it.text}</span></li>)}</ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {!data && loading && <div className="empty-state"><p>正在汇总产品数据…</p></div>}
    </div>
  );
}
