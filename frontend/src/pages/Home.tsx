import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { MetricsOverview, PipelineOverview, TasksOverview } from '../types';
import { IconRefresh } from '../components/icons';
import ActionProgress from '../components/ActionProgress';
import { useActionProgress } from '../lib/actionProgress';
import { kpiSubtitle, resolveKpiKey, selectHomeKpis, trendPoints, type HomeKpiKey } from '../features/home/homeKpis';
import { HomeContextRow, HomeInsightRow, HomeWorkRow } from '../features/home/HomeDashboard';
import WorkloadBoard from '../features/worklog/WorkloadBoard';
import ActivityHeatmap from '../features/home/ActivityHeatmap';

export default function HomePage() {
  const [metrics, setMetrics] = useState<MetricsOverview | null>(null);
  const [metricsFailed, setMetricsFailed] = useState(false);
  const [pipeline, setPipeline] = useState<PipelineOverview | null>(null);
  const [tasks, setTasks] = useState<TasksOverview | null>(null);
  const [tasksSettled, setTasksSettled] = useState(false);
  const syncProgress = useActionProgress();
  const [period, setPeriod] = useState<'seven' | 'thirty'>('seven');
  const [activeMetric, setActiveMetric] = useState<string>('wechat_followers');

  const loadMetrics = useCallback(async () => {
    try {
      setMetrics(await api.getMetrics());
      setMetricsFailed(false);
    } catch {
      setMetricsFailed(true);
    }
  }, []);

  useEffect(() => {
    void loadMetrics();
    api.getPipeline().then(setPipeline).catch(() => setPipeline(null));
    api.getTasksOverview().then(setTasks).catch(() => setTasks(null)).finally(() => setTasksSettled(true));
  }, [loadMetrics]);

  // 打开页面会在后台触发当天的自动采集；采集完成前先轮询几次，让数字自己出现。
  useEffect(() => {
    if (!metrics) return undefined;
    const busy = Object.values(metrics.collect).some((c) => c.running);
    const empty = !metrics.metrics.some((m) => m.id === 'wechat_followers' && m.latest);
    if (!busy && !empty) return undefined;
    const t = window.setTimeout(() => void loadMetrics(), 5000);
    return () => window.clearTimeout(t);
  }, [metrics, loadMetrics]);

  const runSync = async () => {
    try {
      await syncProgress.run(async () => {
        const r = await api.collectMetrics('all');
        setMetrics(r.overview);
        if (r.errors.length) {
          throw new Error(r.errors.map((e) => `${e.source === 'wechat' ? '公众号' : e.source === 'zsxq' ? '私域社群' : e.source === 'xhs' ? '小红书' : e.source}：${e.message}`).join('；'));
        }
      }, { label: '正在刷新公众号与社群数据', successMessage: '刷新完成' });
    } catch {
      await loadMetrics();
    }
  };

  const slots = selectHomeKpis(metrics?.metrics ?? []);
  const trendKey: HomeKpiKey = resolveKpiKey(activeMetric);
  const trendData = useMemo(() => trendPoints(slots.find((s) => s.key === trendKey)?.metric ?? null, period === 'seven' ? 7 : 30), [slots, trendKey, period]);
  const maxTrend = Math.max(1, ...trendData.map((d) => d.value));
  const collectKeys = ['wechat', 'zsxq', 'xhs'] as const;
  const collectLabel: Record<(typeof collectKeys)[number], string> = { wechat: '公众号', zsxq: '私域社群', xhs: '小红书' };
  const anyConfigured = metrics ? collectKeys.some((k) => metrics.collect[k].configured) : false;
  const anyError = metrics ? collectKeys.some((k) => metrics.collect[k].configured && metrics.collect[k].lastError) : false;
  const sourceLabel = metricsFailed ? '读取失败' : !metrics ? '加载中' : anyError ? '部分失败' : slots.some((s) => !s.missing) ? '自动采集' : '暂无数据';
  const errors = metrics ? collectKeys.flatMap((k) => (metrics.collect[k].configured && metrics.collect[k].lastError ? [`${collectLabel[k]}：${metrics.collect[k].lastError}`] : [])) : [];
  const notionConfigured = tasks?.notion.configured ?? null;

  return (
    <div className="ui-page">
      <div className="ui-status-head">
        <div className="ui-status-copy">
          <div className="ui-page-kicker">H-01 · TODAY</div>
          <h1>今日状态</h1>
          <p className="nb-muted" style={{ marginTop: 8, fontSize: 15 }}>{kpiSubtitle(slots)}</p>
        </div>
        <div className="ui-status-actions">
          {anyConfigured && (
            <button className="nb-btn nb-btn--ghost" onClick={runSync} disabled={syncProgress.running}>
              <IconRefresh /> {syncProgress.running ? '刷新中…' : '刷新公众号 / 社群数据'}
            </button>
          )}
        </div>
      </div>

      <ActionProgress progress={syncProgress.progress} onRetry={runSync} />

      {notionConfigured === false && (
        <div className="ui-module">
          <h2 className="ui-module-title"><span className="ui-code">GO</span>快速开始</h2>
          <ol className="nb-muted oc-note" style={{ lineHeight: 1.9 }}>
            <li>在 <code>backend/</code> 下创建 <code>.env.local</code>（可从 <code>.env.example</code> 复制）</li>
            <li>填入 <code>NOTION_API_KEY</code> 和任务库 ID（<code>NOTION_TASK_DATA_SOURCE_ID</code>）</li>
            <li>按 <code>docs/NOTION-TEMPLATE.md</code> 建一个 Notion 任务库（字段照抄即可）</li>
            <li>重启工作台；想先看效果可以设 <code>WORKBENCH_DEMO_MODE=true</code> 进入演示模式</li>
          </ol>
        </div>
      )}

      {errors.length > 0 && (
        <div className="ui-alert ui-alert--error">
          <strong>数据采集失败：</strong>{errors.join('；')}
          <div className="nb-muted" style={{ fontSize: 13, marginTop: 8 }}>
            公众号和社群的数据通过 WORKBENCH_CDP_URL 指向的 Chrome 里已登录的会话读取；登录过期后需要重新登录（公众号要扫码）。
          </div>
        </div>
      )}

      {metrics && !anyConfigured && (
        <p className="nb-muted oc-note">
          自动采集尚未配置：在 <code>backend/.env.local</code> 里设置 <code>WORKBENCH_CDP_URL</code>（指向已登录公众号 / 社群 / 小红书后台的 Chrome）后，这里的数字会自动更新；也可以手动录入指标。
        </p>
      )}

      <div className="home-dashboard">
        <HomeContextRow />
        <ActivityHeatmap />
        <WorkloadBoard />
        <HomeInsightRow
          sourceLabel={sourceLabel}
          source={metricsFailed || anyError ? 'error' : 'live'}
          period={period}
          onPeriod={setPeriod}
          slots={slots}
          trendMetricKey={trendKey}
          onTrendMetric={(key) => setActiveMetric(key)}
          trendData={trendData}
          maxTrend={maxTrend}
        />
        <HomeWorkRow
          review={pipeline?.source.ok ? pipeline.review : []}
          backlog={pipeline?.source.ok ? pipeline.totals.draftBacklog : null}
          focus={tasks?.focus ?? []}
          focusReady={tasksSettled}
        />
      </div>
    </div>
  );
}
