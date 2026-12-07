import { lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePlugins } from '../index';
import type { AutomationSourceId } from '../../types';
import AutomationSourcePanel from './AutomationSourcePanel';

const OpenClawPage = lazy(() => import('../openclaw/OpenClawPage'));

type TabId = 'openclaw' | AutomationSourceId;

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'openclaw', label: 'OpenClaw' },
  { id: 'workbuddy', label: 'WorkBuddy' },
  { id: 'claude-code', label: 'Claude Code' },
];

/** 自动化汇总页：只显示 .env.local 里 WORKBENCH_PLUGINS 启用的助手，每个助手一个标签页，按需加载。 */
export default function AutomationPage() {
  const { enabled } = usePlugins();
  const [params, setParams] = useSearchParams();
  const tabs = TABS.filter((t) => enabled.includes(t.id));
  const requested = params.get('source');
  const current = tabs.find((t) => t.id === requested) ?? tabs[0];

  if (!current) {
    return (
      <div className="ui-page">
        <div className="ui-page-head"><div><div className="ui-page-kicker">O-09 · AUTOMATION</div><h1>自动化</h1></div></div>
        <div className="empty-state"><p>还没有启用任何助手。在 backend/.env.local 设置 WORKBENCH_PLUGINS=openclaw,workbuddy,claude-code（按需选择）并重启后端。</p></div>
      </div>
    );
  }

  return (
    <div>
      {tabs.length > 1 && (
        <div className="ui-page" style={{ paddingBottom: 0 }}>
          <div className="flex gap-2" role="tablist" aria-label="自动化来源" style={{ flexWrap: 'wrap' }}>
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={t.id === current.id}
                className={`nb-btn ${t.id === current.id ? 'nb-btn--primary' : 'nb-btn--ghost'}`}
                onClick={() => setParams({ source: t.id })}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {current.id === 'openclaw' ? (
        <Suspense fallback={null}><OpenClawPage /></Suspense>
      ) : (
        <AutomationSourcePanel key={current.id} source={current.id} label={current.label} />
      )}
    </div>
  );
}
