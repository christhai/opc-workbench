import type { PipelineOverview, PortfolioOverview, PortfolioTaskBrief, ProjectView } from '../../types';
import ProjectCard from './ProjectCard';
import type { LineMeta } from './productStrategy';

export function TaskList({ title, items }: { title: string; items: PortfolioTaskBrief[] }) {
  if (items.length === 0) return null;
  return (
    <div className="pf-tasks">
      <div className="pf-tasks-title">{title}</div>
      <ul className="pf-task-list">
        {items.map((t) => (
          <li key={t.id}>
            <a href={t.url} target="_blank" rel="noreferrer" title={t.name}>{t.name}</a>
            {t.staleDays >= 14 && t.status === 'Doing' && <span className="nb-badge pf-stale" title="超过 14 天没更新">{t.staleDays} 天未动</span>}
            {t.priority && <span className="nb-badge">{t.priority}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 一条产品线自己的内容：简介、项目卡、网站体检、任务统计。放在这条产品线自己的页面里。 */
export default function ProductLineBlock({
  line,
  data,
  pipeline,
  projects,
  setProjects,
}: {
  line: LineMeta;
  data: PortfolioOverview;
  pipeline: PipelineOverview | null;
  projects: ProjectView[];
  setProjects: (fn: (cur: ProjectView[]) => ProjectView[]) => void;
}) {
  const stats = data.products.find((p) => p.product === line.id);
  const sites = data.sites.filter((s) => s.product === line.id);
  const repoOf = (siteId: string) => data.repos.find((r) => r.siteId === siteId);
  return (
    <>
      <p className="nb-muted pf-blurb">{line.blurb}</p>

        {projects.filter((p) => p.product === line.id).map((p) => (
          <ProjectCard key={p.id} project={p} onChanged={(next) => setProjects((cur) => cur.map((x) => (x.id === next.id ? next : x)))} />
        ))}

        {sites.map((s) => {
          const repo = repoOf(s.id);
          return (
            <div key={s.id} className="pf-site">
              <div className="pf-site-head">
                <span className={`oc-dot oc-dot--${s.reachable ? 'ok' : 'bad'}`} />
                <a href={s.url} target="_blank" rel="noreferrer"><strong>{s.name}</strong></a>
                <span className="nb-muted">{s.reachable ? `HTTP ${s.status} · ${s.ms} ms` : s.error || '无法访问'}</span>
              </div>
              <dl className="oc-kv pf-kv">
                <div><dt>线上 sitemap</dt><dd>{s.sitemapUrls ?? '—'} 个 URL</dd></div>
                <div><dt>本地 sitemap</dt><dd>{repo?.localSitemapUrls ?? '—'} 个 URL</dd></div>
                <div><dt>首页正文</dt><dd>{s.prerendered == null ? '—' : s.prerendered ? '有（可被抓取）' : '无（纯前端渲染）'}</dd></div>
                <div><dt>未推送提交</dt><dd className={repo && repo.unpushed > 0 ? 'oc-rate-text--bad' : ''}>{repo ? repo.unpushed : '—'}</dd></div>
                <div><dt>近 7/30 天提交</dt><dd>{repo ? `${repo.commits7d} / ${repo.commits30d}` : '—'}</dd></div>
              </dl>
            </div>
          );
        })}

        {line.id === 'content' && (
          <dl className="oc-kv pf-kv">
            <div><dt>草稿积压</dt><dd>{pipeline?.source.ok ? pipeline.totals.draftBacklog : '—'}</dd></div>
            <div><dt>超 3 天未处理</dt><dd>{pipeline?.source.ok ? pipeline.totals.staleDrafts : '—'}</dd></div>
            <div><dt>已发布 / 占比</dt><dd>{pipeline?.source.ok ? `${pipeline.totals.byStatus.Published ?? 0} · ${Math.round((pipeline.totals.publishedRate ?? 0) * 100)}%` : '—'}</dd></div>
            <div><dt>近 14 天产出</dt><dd>{pipeline?.source.ok ? `${pipeline.daily.reduce((a, d) => a + d.total, 0)} 篇` : '—'}</dd></div>
          </dl>
        )}

        {stats && (
          <>
            <dl className="oc-kv pf-kv">
              <div><dt>在办 Doing</dt><dd>{stats.byStatus.Doing ?? 0}</dd></div>
              <div><dt>待验收 Review</dt><dd>{stats.byStatus.Review ?? 0}</dd></div>
              <div><dt>待做 TO DO</dt><dd>{(stats.byStatus['TO DO'] ?? 0) + (stats.byStatus.Grooming ?? 0)}</dd></div>
              <div><dt>近 30 天完成</dt><dd>{stats.done30d}</dd></div>
              <div><dt>超 14 天未动的 Doing</dt><dd className={stats.staleDoing > 0 ? 'oc-rate-text--bad' : ''}>{stats.staleDoing}</dd></div>
            </dl>
            <TaskList title="OKR / Epic" items={stats.okr} />
            <TaskList title="正在做" items={stats.doing.slice(0, 6)} />
            <TaskList title="等你验收" items={stats.review.slice(0, 4)} />
          </>
        )}
    </>
  );
}
