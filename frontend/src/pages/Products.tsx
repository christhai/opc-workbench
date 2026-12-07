import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { OpenclawOverview, PipelineOverview, PortfolioOverview, PortfolioProductId } from '../types';
import { BOARD_DESIGN, CHANNELS, LINES, ROADMAP, type LineId } from '../features/products/productStrategy';
import { DEFAULT_PLAN, isDefaultPlan, planTotal, rankByHours } from '../features/products/weeklyPlan';
import { cellTitle, cellTone, formatAgo } from '../lib/format';
import { usePlugins } from '../plugins';
import PlanStepper from '../features/products/PlanStepper';
import { usePlan } from '../features/products/usePlan';

const REFRESH_MS = 5 * 60_000;
const PRODUCT_LABEL: Record<PortfolioProductId, string> = {
  content: '公众号业务',
  xhs: '小红书业务',
  demo: '示例产品',
  other: '未归类',
};
const LINE_SHORT: Record<LineId, string> = Object.fromEntries(LINES.map((l) => [l.id, l.short])) as Record<LineId, string>;

function Chip({ label, value, tone, hint }: { label: string; value: string; tone: 'ok' | 'warn' | 'bad'; hint?: string }) {
  return (
    <div className={`oc-chip oc-chip--${tone}`} title={hint}>
      <span className="oc-chip-label">{label}</span>
      <strong className="oc-chip-value">{value}</strong>
    </div>
  );
}

export default function ProductsPage() {
  const [data, setData] = useState<PortfolioOverview | null>(null);
  const [pipeline, setPipeline] = useState<PipelineOverview | null>(null);
  const [runs, setRuns] = useState<OpenclawOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const { plan, setPlan } = usePlan();
  const [searchParams] = useSearchParams();
  const legacyLine = LINES.find((l) => l.id === searchParams.get('line'))?.id ?? null;

  const plugins = usePlugins();
  const openclawEnabled = plugins.enabled.includes('openclaw');

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    const [p, pl, o] = await Promise.allSettled([
      api.getPortfolio(refresh),
      api.getPipeline(),
      openclawEnabled ? api.getOpenclawOverview(14) : Promise.reject(new Error('plugin disabled')),
    ]);
    if (p.status === 'fulfilled') {
      setData(p.value);
      setError('');
    } else {
      setError((p.reason as Error).message);
    }
    if (pl.status === 'fulfilled') setPipeline(pl.value);
    if (o.status === 'fulfilled') setRuns(o.value);
    setLoading(false);
  }, [openclawEnabled]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  const rankIds = useMemo(() => rankByHours(plan), [plan]);
  const total = planTotal(plan);
  const statsOf = (id: PortfolioProductId) => data?.products.find((p) => p.product === id);
  const sitesOf = (id: PortfolioProductId) => data?.sites.filter((s) => s.product === id) ?? [];
  const h = data?.hygiene;
  const topAction = data?.actions[0];
  const boardTotal = h ? h.realTasks + h.autoDrafts : 0;

  if (legacyLine) return <Navigate to={`/products/${legacyLine}`} replace />;

  return (
    <div className="ui-page oc-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">PR-12 · PORTFOLIO</div>
          <h1>产品管理</h1>
          <p className="nb-muted oc-sub">
            这里是所有产品的总览。每条产品线自己的经营指标（流量、会员、收入）、每周时间计划、网站体检和任务，都在它自己的页面里（左边导航“产品管理”下面，或者点下面表格里的名字）；自媒体是给它们引流的渠道，不单独算产品。
            只读视图 · 数据来自 Notion 任务看板、线上网站体检、本地 git{openclawEnabled ? '、自动化任务运行记录' : ''}。
          </p>
        </div>
        <button className="nb-btn" onClick={() => void load(true)} disabled={loading}>{loading ? '刷新中…' : '立即刷新'}</button>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {data && !data.notion.ok && <div className="ui-alert ui-alert--warn">{data.notion.error || 'Notion 任务看板暂不可用，下面的任务统计为空。'}</div>}

      {data && (
        <>
          {topAction && (
            <div className={`pl-insight pl-insight--${topAction.severity === 'high' ? 'bad' : 'warn'}`}>
              <strong>当前最高杠杆的一步：</strong>{topAction.title}。{topAction.why}
            </div>
          )}

          <div className="oc-chips">
            <Chip label="未推送提交" value={String(data.repos.reduce((a, r) => a + r.unpushed, 0))} tone={data.repos.some((r) => r.unpushed > 0) ? 'bad' : 'ok'} hint="三个网站仓库里还没推送的提交" />
            <Chip label="在办(Doing)" value={h ? String(h.doing) : '—'} tone={!h ? 'warn' : h.doing > 8 ? 'bad' : h.doing > 5 ? 'warn' : 'ok'} hint="建议不超过 5 个" />
            <Chip label="无优先级(在办)" value={h?.withoutPriorityPct != null ? `${h.withoutPriorityPct}%` : '—'} tone={(h?.withoutPriorityPct ?? 0) >= 80 ? 'bad' : 'ok'} />
            <Chip label="无截止日期(在办)" value={h?.withoutDuePct != null ? `${h.withoutDuePct}%` : '—'} tone={(h?.withoutDuePct ?? 0) >= 80 ? 'bad' : 'ok'} />
            <Chip label="内容草稿积压" value={pipeline?.source.ok ? String(pipeline.totals.draftBacklog) : '—'} tone={(pipeline?.totals.draftBacklog ?? 0) >= 50 ? 'bad' : 'ok'} />
            {openclawEnabled && <Chip label="自动化成功率(7天)" value={runs ? runs.agents.map((a) => `${Math.round((a.successRate7d ?? 0) * 100)}%`).join(' / ') : '—'} tone={runs && runs.agents.some((a) => (a.successRate7d ?? 1) < 0.8) ? 'warn' : 'ok'} hint={runs ? runs.agents.map((a) => a.id).join(' / ') : undefined} />}
          </div>

          <div className="ui-module">
            <div className="oc-module-head">
              <h2 className="ui-module-title"><span className="ui-code">S-01</span>产品线与每周时间计划</h2>
              <div className="oc-filters">
                {!isDefaultPlan(plan) && <span className="nb-badge pf-modified">已调整</span>}
                <button className="nb-btn pf-small" onClick={() => setPlan({ ...DEFAULT_PLAN })} disabled={isDefaultPlan(plan)}>全部恢复默认</button>
              </div>
            </div>
            <p className="nb-muted oc-note pf-lead">
              每条产品线的每周小时数在它自己的页面里调（小时数越多，优先级越高）；首页的「工作量」会拿它和你的实际投入对比。下面只列总览，点名字进去看指标和任务。
            </p>
            <div className="oc-table-wrap">
              <table className="oc-table">
                <thead><tr><th>优先级</th><th>产品线</th><th>每周计划</th><th>在办 / 待验收 / 待做</th><th>网站</th></tr></thead>
                <tbody>
                  {rankIds.map((id, i) => {
                    const l = LINES.find((x) => x.id === id)!;
                    const st = statsOf(id);
                    const sites = sitesOf(id);
                    const up = sites.filter((s) => s.reachable).length;
                    return (
                      <tr key={id}>
                        <td className="oc-num">#{i + 1}</td>
                        <td><Link to={`/products/${id}`}><strong>{l.name}</strong></Link></td>
                        <td className="oc-num">{plan[id]} 小时{total > 0 ? `（${Math.round((plan[id] / total) * 100)}%）` : ''}</td>
                        <td className="oc-num">{st ? `${st.byStatus.Doing ?? 0} / ${st.byStatus.Review ?? 0} / ${(st.byStatus['TO DO'] ?? 0) + (st.byStatus.Grooming ?? 0)}` : '—'}</td>
                        <td>{sites.length === 0 ? <span className="nb-muted">—</span> : <span><span className={`oc-dot oc-dot--${up === sites.length ? 'ok' : 'bad'}`} /> {up}/{sites.length} 在线</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <h3 className="pf-subhead">不属于某个产品的投入</h3>
            <ul className="pp-rows">
              {[
                { key: 'reserve' as const, name: '自动化与工具', blurb: '做和维护自动化与工具（定时任务、脚本、服务器、备份）' },
                { key: 'agent' as const, name: 'AI 学习与实践', blurb: '学习和实验 AI agent，做工作台等 AI 工具本身（不直接产生收入，建议设个上限）' },
              ].map((row) => (
                <li key={row.key} className="pp-row">
                  <span className="pp-rank">—</span>
                  <div className="pp-name"><strong>{row.name}</strong><span className="nb-muted">{row.blurb}</span></div>
                  <PlanStepper planKey={row.key} name={row.name} plan={plan} setPlan={setPlan} />
                </li>
              ))}
            </ul>
            {total > 0 && (
              <div className="pf-alloc" role="img" aria-label="每周时间分配">
                {rankIds.map((id) => (
                  <span key={id} className={`pf-seg pf-seg--${id}`} style={{ width: `${(plan[id] / total) * 100}%` }} title={`${LINES.find((l) => l.id === id)!.name} ${plan[id]} 小时`}>
                    {plan[id] >= 2 ? `${LINE_SHORT[id]} ${plan[id]}h` : ''}
                  </span>
                ))}
                {plan.reserve > 0 && <span className="pf-seg pf-seg--reserve" style={{ width: `${(plan.reserve / total) * 100}%` }} title={`自动化与工具 ${plan.reserve} 小时`}>{plan.reserve >= 2 ? `自动化 ${plan.reserve}h` : ''}</span>}
                {plan.agent > 0 && <span className="pf-seg pf-seg--agent" style={{ width: `${(plan.agent / total) * 100}%` }} title={`AI 学习与实践 ${plan.agent} 小时`}>{plan.agent >= 2 ? `学习 ${plan.agent}h` : ''}</span>}
              </div>
            )}
            <p className="nb-muted oc-note">合计每周 {total} 小时。</p>
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">T-02</span>引流渠道 → 产品线</h2>
            <p className="nb-muted oc-note pf-lead">自媒体不是产品，是给上面这些产品带流量的渠道。下表“引流目标”是按目前的配置推断的{openclawEnabled ? '；发布情况来自自动化任务近 14 天的运行结果' : '；启用 OpenClaw 插件后，这里还会显示各渠道近 14 天的自动发布情况'}。</p>
            <div className="oc-table-wrap">
              <table className="oc-table">
                <thead><tr><th>渠道</th><th>引流目标</th><th>最近 14 天</th><th>成功 / 失败</th><th>连续天数</th><th>现状</th></tr></thead>
                <tbody>
                  {CHANNELS.map((c) => {
                    const act = runs?.publishActivity.find((p) => c.match.test(p.platform));
                    return (
                      <tr key={c.id} className={act && act.enabledJobs === 0 && !c.manual ? 'oc-row--off' : ''}>
                        <td className="oc-job-name">{c.name}{act && act.enabledJobs === 0 && !c.manual && <span className="nb-badge oc-badge-off">全部禁用</span>}{c.manual && <span className="nb-badge pf-modified">手动发布</span>}</td>
                        <td>{c.feeds.map((f) => <span key={f} className="nb-badge pf-feed">{LINE_SHORT[f]}</span>)}</td>
                        <td>
                          {act ? (
                            <div className="oc-cells">{act.cells.map((cell) => <span key={cell.date} className={`oc-cell oc-cell--${cellTone(cell)}`} title={cellTitle(cell)} />)}</div>
                          ) : <span className="nb-muted">无自动发布任务</span>}
                        </td>
                        <td className="oc-num">{act ? `${act.okTotal} / ${act.failedTotal}` : '—'}</td>
                        <td className="oc-num">{act ? `${act.streakDays} 天` : '—'}</td>
                        <td className="pf-note">{c.note}{act?.lastOkAt ? `（最近成功 ${formatAgo(act.lastOkAt)}）` : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="oc-two">
            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">N-03</span>Notion 任务看板体检</h2>
              {!h ? <div className="empty-state"><p>任务看板暂不可用。</p></div> : (
                <>
                  <div className="pf-board-bar" role="img" aria-label="真实任务与自动稿件占比">
                    <span className="pf-board-real" style={{ width: `${(h.realTasks / boardTotal) * 100}%` }}>{h.realTasks} 真实任务</span>
                    <span className="pf-board-auto" style={{ width: `${(h.autoDrafts / boardTotal) * 100}%` }}>{h.autoDrafts} 自动稿件</span>
                  </div>
                  <dl className="oc-kv oc-kv--col">
                    <div><dt>在办任务（TO DO / Grooming / Doing / Review）</dt><dd>{h.openReal} 个，其中 Doing {h.doing}、Review {h.review}</dd></div>
                    <div><dt>缺少优先级 / 截止日期 / Sprint</dt><dd>{h.withoutPriorityPct}% / {h.withoutDuePct}% / {h.withoutSprintPct}%</dd></div>
                    <div><dt>超过 14 天没更新的 Doing</dt><dd>{h.staleDoing} 个</dd></div>
                    <div><dt>已归档</dt><dd>{h.archived} 个</dd></div>
                  </dl>
                  <p className="nb-muted oc-note">“自动稿件”指 Catalog = 文章输出 的页面（自动化写作流程把稿件写进任务看板留下的），不算工作量。</p>
                </>
              )}
            </div>

            <div className="ui-module">
              <h2 className="ui-module-title"><span className="ui-code">D-04</span>建议的看板设计</h2>
              <ol className="pf-design">
                {BOARD_DESIGN.map((d) => (
                  <li key={d.title}><strong>{d.title}</strong><span>{d.detail}</span></li>
                ))}
              </ol>
              <p className="nb-muted oc-note">这些只是建议，本页不会修改你的 Notion。</p>
            </div>
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">A-05</span>现在该做的事（按影响排序，由规则自动生成）</h2>
            {data.actions.length === 0 ? <div className="empty-state"><p>没有需要处理的事项。</p></div> : (
              <ul className="pf-actions">
                {data.actions.map((a) => (
                  <li key={a.id}>
                    <span className={`nb-badge pf-sev pf-sev--${a.severity}`}>{a.severity === 'high' ? '高' : a.severity === 'medium' ? '中' : '低'}</span>
                    <span className="nb-badge">{PRODUCT_LABEL[a.product]}</span>
                    <span className="pf-action-text"><strong>{a.title}</strong><span className="nb-muted">{a.why}</span></span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">R-06</span>建议节奏</h2>
            <div className="pf-roadmap">
              {ROADMAP.map((ph) => (
                <div key={ph.title} className="pf-phase">
                  <div className="pf-phase-head"><strong>{ph.title}</strong><span className="nb-badge">{ph.when}</span></div>
                  <ul>
                    {ph.items.map((it) => (
                      <li key={it.text}>
                        <span className="nb-badge pf-feed">{it.line === 'all' ? '全部' : LINE_SHORT[it.line]}</span>
                        <span>{it.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {!data && loading && <div className="empty-state"><p>正在汇总产品数据…</p></div>}
    </div>
  );
}
