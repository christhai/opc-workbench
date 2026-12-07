import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Heart, Star, UserPlus } from 'pixelarticons/react';
import type { FocusItem, PipelineItem } from '../../types';
import { formatNumber } from '../../components/widgets';
import HomeClock from '../../components/HomeClock';
import HomeWeather from '../../components/HomeWeather';
import LieflatChunkyBars from '../../components/charts/LieflatChunkyBars';
import { HOME_KPI_KEYS, formatKpi, type HomeKpiKey, type HomeKpiSlot } from './homeKpis';
import { formatDelta } from '../products/metricsPresentation';
import { ageLabel } from '../pipeline/pipelinePresentation';
import { PRODUCT_NAME } from '../tasks/tasksPresentation';

const HOME_KPI_ICONS = {
  wechat_followers: Heart,
  wechat_reads_yesterday: Eye,
  wechat_new_yesterday: UserPlus,
  zsxq_members: Star,
} as const;

function HomeCoreMetricCard({ slot }: { slot: HomeKpiSlot }) {
  const MetricIcon = HOME_KPI_ICONS[slot.key];
  const delta = slot.metric ? formatDelta(slot.metric) : null;
  return (
    <div
      className={`ui-metric home-core-metric${slot.missing ? ' is-missing' : ''}`}
      data-metric-key={slot.key}
    >
      <div className="home-core-metric-head">
        <div className="ui-metric-label">{slot.label}</div>
        <span className="home-core-metric-icon" aria-hidden="true">
          <MetricIcon width={32} height={32} />
        </span>
      </div>
      {slot.missing || !slot.metric ? (
        <>
          <div className="ui-data">—</div>
          <div className="home-core-metric-empty">数据暂缺</div>
        </>
      ) : (
        <>
          <div className="ui-data">{formatKpi(slot.metric.latest!.value)}</div>
          {delta && delta.tone !== 'none' && <div className={`home-kpi-delta home-kpi-delta--${delta.tone}`}>{delta.text}</div>}
        </>
      )}
    </div>
  );
}

export function HomeContextRow() {
  const [locationLabel, setLocationLabel] = useState<string>();
  return (
    <section className="home-context-row" aria-label="本地环境">
      <div className="ui-module home-context-clock">
        <HomeClock locationLabel={locationLabel} />
      </div>
      <div className="ui-module home-context-weather">
        <HomeWeather onLocationResolved={setLocationLabel} />
      </div>
    </section>
  );
}

export function HomeInsightRow({
  sourceLabel,
  source,
  period,
  onPeriod,
  slots,
  trendMetricKey,
  onTrendMetric,
  trendData,
  maxTrend,
}: {
  sourceLabel: string;
  source: string;
  period: 'seven' | 'thirty';
  onPeriod: (period: 'seven' | 'thirty') => void;
  slots: HomeKpiSlot[];
  trendMetricKey: HomeKpiKey;
  onTrendMetric: (key: HomeKpiKey) => void;
  trendData: Array<{ label: string; value: number }>;
  maxTrend: number;
}) {
  const metricsByKey = new Map(slots.map((slot) => [slot.key, slot]));
  return (
    <section className="home-insight-row" aria-label="公众号与社群走势">
      <div className="ui-module home-insight-trend">
        <div className="ui-module-head">
          <h2 className="ui-module-title"><span className="ui-code">T-01</span>趋势</h2>
          <div className="ui-tabs" style={{ marginBottom: 0 }}>
            <button className={`ui-tab ${period === 'seven' ? 'ui-tab--active' : ''}`} onClick={() => onPeriod('seven')}>7 天</button>
            <button className={`ui-tab ${period === 'thirty' ? 'ui-tab--active' : ''}`} onClick={() => onPeriod('thirty')}>30 天</button>
          </div>
        </div>
        <div className="home-insight-trend-body">
          <div className="flex gap-2 mb-3" style={{ flexWrap: 'wrap' }}>
            {HOME_KPI_KEYS.map((key) => (
              <button key={key} className={`nb-chip ${trendMetricKey === key ? 'nb-chip--active' : ''}`} onClick={() => onTrendMetric(key)}>
                {metricsByKey.get(key)?.label ?? key}
              </button>
            ))}
          </div>
          {trendData.length < 2 ? (
            <div className="empty-state">
              <p>趋势需要时间积累：每天打开一次工作台会记录一个数据点，目前这个指标有 {trendData.length} 天的记录。</p>
            </div>
          ) : (
            <div className="trend-scroll">
              <LieflatChunkyBars
                data={trendData}
                maxValue={maxTrend}
                height={248}
                valueFormatter={formatNumber}
                ariaLabel={`T-01 ${metricsByKey.get(trendMetricKey)?.label ?? trendMetricKey}趋势`}
              />
            </div>
          )}
        </div>
      </div>
      <div className="ui-module home-insight-metrics">
        <div className="ui-module-head">
          <h2 className="ui-module-title"><span className="ui-code">M-01</span>公众号 · 私域社群关键指标</h2>
          <span className={`nb-badge ${source === 'error' ? 'nb-badge--red' : ''}`}>{sourceLabel}</span>
        </div>
        <div className="home-metric-grid">
          {slots.map((slot) => (
            <HomeCoreMetricCard key={slot.key} slot={slot} />
          ))}
        </div>
      </div>
    </section>
  );
}

export function HomeWorkRow({
  review,
  backlog,
  focus,
  focusReady,
}: {
  review: PipelineItem[];
  backlog: number | null;
  focus: FocusItem[];
  focusReady: boolean;
}) {
  const preview = review.slice(0, 5);
  return (
    <section className="home-work-row" aria-label="待审核稿件与今日聚焦">
      <div className="ui-module home-work-notes">
        <div className="ui-module-head">
          <h2 className="ui-module-title"><span className="ui-code">N-01</span>待审核的新稿</h2>
          <Link to="/pipeline" className="nb-btn nb-btn--ghost">内容流水线</Link>
        </div>
        {backlog != null && (
          <div className="nb-muted" style={{ fontSize: 13, marginBottom: 10 }}>近 48 小时新稿 {review.length} 篇 · 草稿积压 {backlog} 篇</div>
        )}
        {preview.length === 0 ? (
          <div className="empty-state"><p>近 48 小时没有需要审核的新稿。</p></div>
        ) : (
          <ul className="home-review-list">
            {preview.map((it) => (
              <li key={it.id}>
                <span className="oc-mono home-review-age">{ageLabel(it.ageDays)}</span>
                <span className="nb-badge home-review-cat">{it.category}</span>
                <a href={it.url} target="_blank" rel="noreferrer" title={it.title}>{it.title}</a>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="ui-module home-work-todos">
        <div className="ui-module-head">
          <h2 className="ui-module-title"><span className="ui-code">Q-01</span>今日聚焦</h2>
          <span className="nb-badge">{focus.length} 件</span>
        </div>
        {!focusReady ? (
          <div className="nb-muted" style={{ fontSize: 13 }}>正在读取 Notion 看板…</div>
        ) : focus.length === 0 ? (
          <div className="empty-state">
            <div className="empty-face">✓</div>
            <p>今天没有需要特别聚焦的事项</p>
          </div>
        ) : (
          <ol className="home-focus-list">
            {focus.map((f, i) => (
              <li key={f.id}>
                <span className="tk-focus-n">{i + 1}</span>
                <span className="home-focus-main">
                  {f.url ? <a href={f.url} target="_blank" rel="noreferrer" title={f.title}>{f.title}</a> : <span title={f.title}>{f.title}</span>}
                  <span className="nb-muted">{f.reason} · Notion{f.product ? ` · ${PRODUCT_NAME[f.product]}` : ''}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
        <Link to="/todos" className="nb-btn nb-btn--ghost" style={{ marginTop: 12 }}>打开待办</Link>
      </div>
    </section>
  );
}
