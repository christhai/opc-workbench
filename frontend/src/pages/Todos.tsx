import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { PortfolioProductId, TaskCard, TasksOverview } from '../types';
import {
  FOCUS_RULE_TEXT,
  PRODUCT_NAME,
  PRODUCT_ORDER,
  countByProduct,
  dueLabel,
  filterCards,
  staleBadge,
} from '../features/tasks/tasksPresentation';

const REFRESH_MS = 2 * 60_000;
const COLUMN_LIMIT = 10;

function Chip({ label, value, tone, hint }: { label: string; value: string; tone: 'ok' | 'warn' | 'bad'; hint?: string }) {
  return (
    <div className={`oc-chip oc-chip--${tone}`} title={hint}>
      <span className="oc-chip-label">{label}</span>
      <strong className="oc-chip-value">{value}</strong>
    </div>
  );
}

function TaskColumn({ title, tone, cards, today, showProduct }: { title: string; tone: string; cards: TaskCard[]; today: string; showProduct: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? cards : cards.slice(0, COLUMN_LIMIT);
  return (
    <div className="tk-col">
      <div className={`ag-bucket-head tk-head--${tone}`}>{title} · {cards.length}</div>
      {cards.length === 0 ? <p className="nb-muted oc-note">无</p> : (
        <ul className="tk-list">
          {shown.map((c) => {
            const due = dueLabel(c.due, today);
            const stale = staleBadge(c);
            return (
              <li key={c.id}>
                <a href={c.url} target="_blank" rel="noreferrer" title={c.name}>{c.name}</a>
                <span className="tk-tags">
                  {c.priority && <span className="nb-badge">{c.priority}</span>}
                  {due && <span className={`nb-badge ${due.overdue ? 'pf-stale' : ''}`}>{due.text}</span>}
                  {stale && <span className="nb-badge pf-stale">{stale}</span>}
                  {showProduct && <span className="nb-badge tk-prod">{PRODUCT_NAME[c.product]}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {cards.length > COLUMN_LIMIT && (
        <button className="nb-btn ag-toggle" onClick={() => setAll((v) => !v)}>{all ? '收起' : `展开全部 ${cards.length} 条`}</button>
      )}
    </div>
  );
}

export default function TodosPage() {
  const [data, setData] = useState<TasksOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [product, setProduct] = useState<PortfolioProductId | 'all'>('all');

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      setData(await api.getTasksOverview(refresh));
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

  const n = data?.notion;
  const allOpen = useMemo(() => (n ? [...n.columns.doing, ...n.columns.review, ...n.columns.todo] : []), [n]);
  const productCounts = useMemo(() => countByProduct(allOpen), [allOpen]);
  const today = data?.today ?? '';

  return (
    <div className="ui-page oc-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">T-02 · TASKS</div>
          <h1>待办</h1>
          <p className="nb-muted oc-sub">
            Notion 任务看板 · 只读视图，要完成或修改请回到 Notion{data ? ` · 今天 ${data.today}` : ''}
          </p>
        </div>
        <button className="nb-btn" onClick={() => void load(true)} disabled={loading}>{loading ? '刷新中…' : '立即刷新'}</button>
      </div>

      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {n && !n.ok && <div className="ui-alert ui-alert--warn">{n.error || 'Notion 任务看板暂不可用'}</div>}
      {n?.ok && n.error && <div className="ui-alert ui-alert--warn">{n.error}</div>}
      {n && !n.configured && (
        <div className="ui-alert ui-alert--warn">
          尚未配置 Notion。请在 <code>backend/.env.local</code> 填写 NOTION_API_KEY 与任务库 ID 后重启后端。
        </div>
      )}

      {data && n && (
        <>
          <div className="oc-chips">
            <Chip label="Notion 在办" value={n.ok ? String(n.counts.doing) : '—'} tone={!n.ok ? 'warn' : n.counts.doing > 8 ? 'bad' : n.counts.doing > 5 ? 'warn' : 'ok'} hint="建议同时在办不超过 5 个" />
            <Chip label="等你验收 Review" value={n.ok ? String(n.counts.review) : '—'} tone={n.ok && n.counts.review > 8 ? 'warn' : 'ok'} />
            <Chip label="待做 TO DO" value={n.ok ? String(n.counts.todo) : '—'} tone="ok" />
            <Chip label="今日聚焦" value={String(data.focus.length)} tone="ok" />
          </div>

          <div className="ui-module">
            <h2 className="ui-module-title"><span className="ui-code">F-01</span>今日聚焦（最多 5 件）</h2>
            {data.focus.length === 0 ? (
              <div className="empty-state"><p>{n.ok ? '今天没有需要特别聚焦的事项。' : '接入 Notion 看板后，这里会列出今天最该做的事。'}</p></div>
            ) : (
              <ol className="tk-focus">
                {data.focus.map((f, i) => (
                  <li key={f.id}>
                    <span className="tk-focus-n">{i + 1}</span>
                    <span className="tk-focus-main">
                      {f.url ? <a href={f.url} target="_blank" rel="noreferrer" title={f.title}>{f.title}</a> : <span title={f.title}>{f.title}</span>}
                      <span className="nb-muted">{f.reason}</span>
                    </span>
                    <span className="tk-tags">
                      <span className="nb-badge">Notion</span>
                      {f.product && <span className="nb-badge tk-prod">{PRODUCT_NAME[f.product]}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <p className="nb-muted oc-note">{FOCUS_RULE_TEXT}</p>
          </div>

          <div className="ui-module">
            <div className="oc-module-head">
              <h2 className="ui-module-title"><span className="ui-code">N-03</span>Notion 任务看板</h2>
              <Link to="/products" className="nb-btn pf-small">产品管理</Link>
            </div>
            {!n.ok ? <div className="empty-state"><p>尚未接入。</p></div> : (
              <>
                <div className="tk-filters" role="group" aria-label="按产品线筛选">
                  <button className={`nb-chip ${product === 'all' ? 'nb-chip--active' : ''}`} onClick={() => setProduct('all')}>全部 {allOpen.length}</button>
                  {PRODUCT_ORDER.filter((p) => productCounts[p]).map((p) => (
                    <button key={p} className={`nb-chip ${product === p ? 'nb-chip--active' : ''}`} onClick={() => setProduct(p)}>{PRODUCT_NAME[p]} {productCounts[p]}</button>
                  ))}
                </div>
                <TaskColumn title="正在做 Doing" tone="doing" cards={filterCards(n.columns.doing, product)} today={today} showProduct={product === 'all'} />
                <TaskColumn title="等你验收 Review" tone="review" cards={filterCards(n.columns.review, product)} today={today} showProduct={product === 'all'} />
                <TaskColumn title="待做 TO DO" tone="todo" cards={filterCards(n.columns.todo, product)} today={today} showProduct={product === 'all'} />
                {n.hygiene && (
                  <p className="nb-muted oc-note">
                    看板体检：在办任务 {n.hygiene.openReal} 个，{n.hygiene.withoutPriorityPct}% 没有优先级、{n.hygiene.withoutDuePct}% 没有截止日期；另有 {n.hygiene.autoDrafts} 条自动稿件已被排除在本页之外。
                  </p>
                )}
              </>
            )}
          </div>
        </>
      )}

      {!data && loading && <div className="empty-state"><p>正在读取 Notion 看板…</p></div>}
    </div>
  );
}
