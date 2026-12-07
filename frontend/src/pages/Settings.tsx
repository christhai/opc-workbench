import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AppSettings, XhsAccountInfo, XhsVerificationStatus, ConnectorStatus, IntegrationsInfo } from '../types';
import ActionProgress from '../components/ActionProgress';
import { useActionProgress } from '../lib/actionProgress';

function statusLabel(status: XhsVerificationStatus): string {
  switch (status) {
    case 'verified':
      return '已验证';
    case 'mismatch':
      return '账号不匹配';
    case 'unconnected':
      return '未连接';
    default:
      return '未知';
  }
}

function formatNumber(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)} 万`;
  return n.toLocaleString();
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [refreshMinutes, setRefreshMinutes] = useState(30);
  const [saved, setSaved] = useState(false);
  // 后端连接状态：'loading' | 'online' | 'offline' | 'error'
  const [backend, setBackend] = useState<'loading' | 'online' | 'offline' | 'error'>('loading');
  const [backendMsg, setBackendMsg] = useState('');
  // 小红书账号连接状态
  const [account, setAccount] = useState<XhsAccountInfo | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountSync, setAccountSync] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [accountMsg, setAccountMsg] = useState('');
  const [aiNotice, setAiNotice] = useState('');
  const verifyProgress = useActionProgress();
  const aiCacheProgress = useActionProgress();
  const [feishuConnector, setFeishuConnector] = useState<ConnectorStatus | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationsInfo | null>(null);
  const [plugins, setPlugins] = useState<{ enabled: string[]; available: Array<{ id: string; name: string; description: string }> } | null>(null);

  const loadAccount = useCallback(async () => {
    setAccountLoading(true);
    setAccountMsg('');
    try {
      const a = await api.getAccount();
      setAccount(a);
    } catch (e) {
      setAccountMsg((e as Error).message);
    } finally {
      setAccountLoading(false);
    }
  }, []);

  const verifyAndSync = useCallback(async () => {
    setAccountSync('loading');
    setAccountMsg('');
    try {
      await verifyProgress.run(async () => {
        const r = await api.verifyAndSync();
        setAccountMsg(r.message ?? '');
        setAccountSync(r.ok ? 'done' : 'error');
      }, { label: '正在验证并同步账号', successMessage: '验证完成' });
    } catch (e) {
      setAccountMsg((e as Error).message);
      setAccountSync('error');
    } finally {
      await loadAccount();
      setAccountSync('idle');
    }
  }, [loadAccount, verifyProgress.run]);

  const loadBackend = useCallback(async () => {
    setBackend('loading');
    setBackendMsg('');
    try {
      await api.health();
      setBackend('online');
    } catch (e) {
      setBackend('offline');
      setBackendMsg((e as Error).message);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const s = await api.getSettings();
      setSettings(s);
      setRefreshMinutes(s.refreshMinutes);
    } catch (e) {
      setBackend('offline');
      setBackendMsg((e as Error).message);
    }
  }, []);

  const loadConnectorStatus = useCallback(async () => {
    try {
      const status = await api.getConnectorStatus();
      setFeishuConnector(status.connectors.find((c) => c.id === 'feishu') || null);
    } catch {
      /* 连接器状态不可用时静默降级 */
    }
  }, []);

  useEffect(() => {
    loadBackend();
    loadSettings();
    loadAccount();
    void loadConnectorStatus();
    api.getPlugins().then(setPlugins).catch(() => setPlugins(null));
    api.getIntegrations().then(setIntegrations).catch(() => setIntegrations(null));
  }, [loadBackend, loadSettings, loadAccount, loadConnectorStatus]);

  const save = async () => {
    try {
      await api.updateSettings({ refreshMinutes });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setBackend('offline');
      setBackendMsg((e as Error).message);
    }
  };

  // 后端未连接：显示明确错误，不再永久"加载设置中…"
  if (backend === 'offline' || backend === 'error') {
    return (
      <div className="ui-page">
        <div className="ui-page-head">
          <div>
            <div className="ui-page-kicker">S-07 · SETTINGS</div>
            <h1>设置</h1>
          </div>
        </div>
        <div className="ui-alert ui-alert--error">
          <h2 className="nb-section-title" style={{ fontSize: 20 }}>后端未连接</h2>
          <p style={{ fontSize: 14, lineHeight: 1.7 }}>
            无法连接到本机后端服务。设置页需要后端提供数据，当前处于离线状态。
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12, fontSize: 14 }}>
            <div><strong>1. 确认后端已启动</strong> — 在项目目录运行：<code>./start.sh</code></div>
            <div><strong>2. 手动检查</strong> — 浏览器访问 <code>http://localhost:3456/api/health</code>，应返回 <code>{'{ "ok": true }'}</code></div>
            <div><strong>3. 常见原因</strong> — Node 版本不匹配或 better-sqlite3 编译失败，请根据后端控制台提示修复。</div>
          </div>
          {backendMsg && (
            <div className="nb-muted" style={{ fontSize: 13, marginTop: 10, wordBreak: 'break-all' }}>
              错误信息：{backendMsg}
            </div>
          )}
          <button className="nb-btn nb-btn--denim" style={{ marginTop: 16 }} onClick={loadBackend}>
            重试连接
          </button>
        </div>
      </div>
    );
  }

  if (!settings) {
    return <div className="nb-card empty-state"><p>加载设置中…</p></div>;
  }

  const xhsPanel = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p className="nb-muted" style={{ fontSize: 13, margin: 0 }}>
        工作台只会同步你在本机环境变量中配置的目标账号。以下信息由后端实时校验，避免把其他账号的数据误展示为当前账号。
      </p>
      {accountLoading && !account ? (
          <div className="nb-muted" style={{ fontSize: 14 }}>正在核对账号…</div>
        ) : account ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 14 }}>
            {/* 验证状态徽标 */}
            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
              <span className={`nb-badge ${account.verificationStatus === 'verified' ? 'nb-badge--olive' : account.verificationStatus === 'mismatch' ? 'nb-badge--red' : 'nb-badge--denim'}`}>
                {statusLabel(account.verificationStatus)}
              </span>
              <span className="nb-muted" style={{ fontSize: 13 }}>最后验证 {account.verifiedAt ? new Date(account.verifiedAt).toLocaleString() : '—'}</span>
            </div>

            <div className="cluster-row">
              <span className="nb-badge nb-badge--denim">预期账号</span>
              <div style={{ fontSize: 14 }}><strong>{account.expected.displayName}</strong></div>
            </div>
            <div className="cluster-row">
              <span className="nb-badge nb-badge--denim">公开主页ID</span>
              <div style={{ fontSize: 13, wordBreak: 'break-all' }}>{account.expected.publicUserId}</div>
            </div>
            <div className="cluster-row">
              <span className="nb-badge nb-badge--denim">Chrome 当前账号</span>
              <div style={{ fontSize: 14 }}>{account.loginDisplayName ?? '—'}</div>
            </div>
            <div className="cluster-row">
              <span className="nb-badge nb-badge--denim">粉丝</span>
              <div style={{ fontSize: 14 }}>{account.followers != null ? formatNumber(account.followers) : '—'}</div>
            </div>
            <div className="cluster-row">
              <span className="nb-badge nb-badge--denim">笔记数</span>
              <div style={{ fontSize: 14 }}>{account.notesCount ?? '—'}</div>
            </div>
            <div className="cluster-row">
              <span className="nb-badge nb-badge--denim">最后同步</span>
              <div style={{ fontSize: 14 }}>{account.lastSyncAt ? new Date(account.lastSyncAt).toLocaleString() : '尚未同步'}</div>
            </div>

            <div className="flex gap-2" style={{ marginTop: 6, flexWrap: 'wrap' }}>
              <button
                className="nb-btn nb-btn--primary"
                onClick={verifyAndSync}
                disabled={accountSync === 'loading' || verifyProgress.running}
              >
                {verifyProgress.running ? '验证并同步中…' : '验证并同步'}
              </button>
              <a className="nb-btn nb-btn--ghost" href={account.publicProfileUrl} target="_blank" rel="noreferrer">
                查看公开主页 ↗
              </a>
              <a className="nb-btn nb-btn--ghost" href={account.creatorCenterUrl} target="_blank" rel="noreferrer">
                打开创作中心 ↗
              </a>
            </div>

            {accountMsg && (
              <div className="nb-muted" style={{ fontSize: 13, color: account.verificationStatus === 'verified' ? 'inherit' : 'var(--red)' }}>
                {accountMsg}
              </div>
            )}
            <ActionProgress progress={verifyProgress.progress} onRetry={verifyAndSync} />
          </div>
        ) : (
          <div className="nb-muted" style={{ fontSize: 14 }}>{accountMsg || '无法获取账号信息。'}</div>
        )}
    </div>
  );

  return (
    <div className="ui-page">
      <div className="ui-page-head">
        <div>
          <div className="ui-page-kicker">S-07 · SETTINGS</div>
          <h1>设置</h1>
        </div>
      </div>

      <div className="grid-2 setting-section" style={{ alignItems: 'start' }}>
        <div className="ui-module">
          <h2 className="ui-module-title"><span className="ui-code">SYS</span>系统</h2>

          <label className="setting-label">数据刷新间隔（分钟）</label>
          <input
            className="nb-input"
            type="number"
            min={5}
            value={refreshMinutes}
            onChange={(e) => setRefreshMinutes(Number(e.target.value))}
          />

          <div className="mt-4">
            <button className="nb-btn nb-btn--primary" onClick={save}>{saved ? '已保存' : '保存设置'}</button>
          </div>
        </div>

        <div className="ui-module">
          <h2 className="ui-module-title"><span className="ui-code">DATA</span>数据源</h2>
          <p className="nb-muted" style={{ fontSize: 14, lineHeight: 1.8 }}>
            Notion 是主数据源（任务看板、内容流水线、经营规划）。在 <code>backend/.env.local</code> 配置
            <code>NOTION_API_KEY</code> 与各个数据库 / 数据源 ID 后重启后端即可接入。
            经营指标（公众号、私域社群、小红书）通过本机已登录的 Chrome 会话自动采集（需设置 WORKBENCH_CDP_URL）。
          </p>
        </div>
      </div>

      <div className="ui-module mt-4 setting-section">
        <h2 className="ui-module-title"><span className="ui-code">AGENT</span>AI 助手接入</h2>
        <p className="nb-muted" style={{ fontSize: 13, marginTop: 4, marginBottom: 12 }}>
          本机的 AI 助手可以通过令牌接口回写工时、读取汇总。OpenClaw、Claude Code、WorkBuddy 和其他本机 Agent 用的是同一套接口，不需要为每个助手单独开启。
          在 <code>backend/.env.local</code> 设置 <code>WORKBENCH_AGENT_TOKEN</code> 并重启后端；接口说明见 <code>docs/AGENT-API.md</code>。
        </p>
        {integrations ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 14 }}>
            <div className="cluster-row">
              <span className={`nb-badge ${integrations.agents.tokenConfigured ? 'nb-badge--olive' : 'nb-badge--denim'}`}>
                {integrations.agents.tokenConfigured ? '接口已启用' : '接口未启用'}
              </span>
              <div className="nb-muted" style={{ fontSize: 13 }}>
                {integrations.agents.tokenConfigured ? '令牌已配置（页面不显示令牌）' : '未配置 WORKBENCH_AGENT_TOKEN，/api/agent/* 返回 503'}
                {' · '}
                最近一次 Agent 写入：{integrations.agents.lastWriteAt ? new Date(integrations.agents.lastWriteAt).toLocaleString() : '暂无'}
              </div>
            </div>
            {integrations.agents.clients.map((c) => (
              <div key={c.id} className="cluster-row" style={{ alignItems: 'flex-start' }}>
                <span className="nb-badge nb-badge--denim">{c.name}</span>
                <div className="nb-muted" style={{ fontSize: 13 }}>{c.how}</div>
              </div>
            ))}
          </div>
        ) : (
          <div className="nb-muted" style={{ fontSize: 14 }}>正在读取接入状态…</div>
        )}
      </div>

      <div className="ui-module mt-4 setting-section">
        <h2 className="ui-module-title"><span className="ui-code">PLUG</span>插件（可选页面）</h2>
        <p className="nb-muted" style={{ fontSize: 13, marginTop: 4, marginBottom: 12 }}>
          插件按需加载：在 <code>backend/.env.local</code> 设置
          <code> WORKBENCH_PLUGINS=openclaw,workbuddy,claude-code</code>（只写你用的，逗号分隔）并重启后端，
          对应助手的自动化任务就会出现在「自动化」页面的标签页里；未启用的插件不会注册接口，也不会读取它的本地数据。
        </p>
        {plugins ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 14 }}>
            {plugins.available.map((p) => {
              const on = plugins.enabled.includes(p.id);
              return (
                <div key={p.id} className="cluster-row" style={{ alignItems: 'flex-start' }}>
                  <span className={`nb-badge ${on ? 'nb-badge--olive' : 'nb-badge--denim'}`}>{on ? '已启用' : '未启用'}</span>
                  <div>
                    <div><strong>{p.name}</strong> <span className="nb-muted" style={{ fontSize: 12 }}>({p.id})</span></div>
                    <div className="nb-muted" style={{ fontSize: 13 }}>{p.description}</div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="nb-muted" style={{ fontSize: 14 }}>正在读取插件状态…</div>
        )}
      </div>

      <div className="ui-module mt-4 setting-section">
        <h2 className="ui-module-title"><span className="ui-code">PLAT</span>平台连接</h2>
        <p className="nb-muted" style={{ fontSize: 13, marginTop: 4, marginBottom: 12 }}>
          这里只显示配置是否存在，不代表采集已成功。采集都是只读，通过本机登录态进行，默认关闭。点击每一项展开连接步骤和详情。
        </p>
        {integrations ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 14 }}>
            {integrations.platforms.map((p) => (
              <details
                key={p.id}
                className={`plat-item${p.id === 'xhs' && account?.verificationStatus === 'mismatch' ? ' plat-item--alert' : ''}`}
                open={p.id === 'xhs' && account?.verificationStatus === 'mismatch' ? true : undefined}
              >
                <summary className="plat-summary">
                  <span className={`nb-badge ${p.state === 'configured' ? 'nb-badge--olive' : 'nb-badge--denim'}`}>
                    {p.state === 'configured' ? '已配置' : p.state === 'planned' ? '规划中' : '未配置'}
                  </span>
                  <span className="plat-title">
                    <strong>{p.name}</strong>
                    <span className="nb-muted" style={{ fontSize: 13 }}>{p.detail}</span>
                  </span>
                  <span className="plat-chevron" aria-hidden="true">▸</span>
                </summary>
                <div className="plat-body">
                  {p.id === 'xhs' && <><h3 className="plat-sub">账号连接</h3>{xhsPanel}</>}
                  <h3 className="plat-sub">{p.id === 'xhs' ? '连接与修复指引' : '连接步骤'}</h3>
                  <ol className="plat-steps">{p.steps.map((t) => <li key={t}>{t}</li>)}</ol>
                  {p.id === 'xhs' && (
                    <div className="nb-muted" style={{ fontSize: 13, marginTop: 8 }}>
            说明：正式模式同步失败不会自动展示「演示数据」。演示数据（demo）只能在显式开启 demo 模式时出现，且页面会显著标记「演示数据」。同步失败时，请先修复上述问题，工作台会对失效请求返回明确错误提示。
          </div>
                  )}
                </div>
              </details>
            ))}
            {integrations.supplements.map((s) => (
              <details key={s.id} className="plat-item">
                <summary className="plat-summary">
                  <span className={`nb-badge ${s.state === 'installed' ? 'nb-badge--olive' : 'nb-badge--denim'}`}>{s.state === 'installed' ? '已安装' : '未安装'}</span>
                  <span className="plat-title">
                    <strong>{s.name}{s.version && <span className="nb-muted" style={{ fontSize: 12, fontWeight: 400 }}> · {s.version}</span>}</strong>
                    <span className="nb-muted" style={{ fontSize: 13 }}>{s.detail}</span>
                  </span>
                  <span className="plat-chevron" aria-hidden="true">▸</span>
                </summary>
                <div className="plat-body">
                  <h3 className="plat-sub">连接步骤</h3>
                  <ol className="plat-steps">{s.steps.map((t) => <li key={t}>{t}</li>)}</ol>
                </div>
              </details>
            ))}
          </div>
        ) : (
          <div className="nb-muted" style={{ fontSize: 14 }}>正在读取平台状态…</div>
        )}
      </div>

      <div className="ui-module mt-4 setting-section">
        <h2 className="ui-module-title"><span className="ui-code">TODO</span>待办连接器</h2>
        <p className="nb-muted" style={{ fontSize: 13, marginBottom: 12 }}>
          默认只读。飞书当前是 bot 身份，可见群为 0，用户 token 缺失。若要读取个人聊天，请本机运行：
          <code> lark-cli auth login --domain im,calendar,vc</code>
          然后在此配置群聊 allowlist，或打开「允许全部会话」。P2P 默认关闭。
        </p>
        {feishuConnector && (
          <p className="nb-muted" style={{ fontSize: 13, margin: '0 0 10px' }}>
            飞书：{feishuConnector.available ? '已连接' : (feishuConnector.statusLabel || '未连接')}
          </p>
        )}
        <label className="todo-switch"><input type="checkbox" checked={settings.feishuEnabled !== false} onChange={(e) => api.updateSettings({ feishuEnabled: e.target.checked }).then(setSettings)} />飞书只读</label>
        <label className="todo-switch"><input type="checkbox" checked={Boolean(settings.autoScheduleEnabled)} onChange={(e) => api.updateSettings({ autoScheduleEnabled: e.target.checked }).then(setSettings)} />自动排程</label>
        <label className="todo-switch"><input type="checkbox" checked={Boolean(settings.autoCompleteEnabled)} onChange={(e) => api.updateSettings({ autoCompleteEnabled: e.target.checked }).then(setSettings)} />自动确认完成</label>
        <label className="todo-switch"><input type="checkbox" checked={Boolean(settings.feishuP2pEnabled)} onChange={(e) => api.updateSettings({ feishuP2pEnabled: e.target.checked }).then(setSettings)} />飞书 P2P（需 user identity）</label>
        <label className="todo-switch"><input type="checkbox" checked={Boolean(settings.feishuAllowAll)} onChange={(e) => api.updateSettings({ feishuAllowAll: e.target.checked }).then(setSettings)} />飞书允许全部可见会话（含群与已开的 P2P）</label>
        <label className="todo-switch"><input type="checkbox" checked={Boolean(settings.aiAnalysisEnabled)} onChange={async (e) => {
          const enable = e.target.checked;
          if (enable && !window.confirm('开启后，经过脱敏裁剪的飞书片段会发送给 AI 服务。原始聊天记录不会上传。确认开启？')) return;
          try {
            const next = await api.updateSettings({ aiAnalysisEnabled: enable, confirmAiUpload: enable });
            setSettings(next);
            setAiNotice(enable
              ? 'AI 分析已开启；请到待办页点击立即同步，或等待下一次自动同步。'
              : '');
          } catch (err) {
            window.alert((err as Error).message);
          }
        }} />AI 分析飞书消息（默认关）</label>
        {aiNotice && <p className="nb-muted" style={{ fontSize: 13, margin: '6px 0 10px' }}>{aiNotice}</p>}
        <label className="todo-switch"><input type="checkbox" checked={Boolean(settings.aiAutoSyncEnabled)} disabled={!settings.aiAnalysisEnabled} onChange={(e) => api.updateSettings({ aiAutoSyncEnabled: e.target.checked }).then(setSettings)} />定时自动 AI 同步（依赖上一开关）</label>
        <div className="flex gap-2" style={{ flexWrap: 'wrap', marginTop: 12 }}>
          <button className="nb-btn nb-btn--ghost" disabled={aiCacheProgress.running} onClick={() => {
            void aiCacheProgress.run(
              () => api.clearAiCache().then(() => window.alert('已清空 AI 分析缓存与待复核派生数据，未删除待办与日程')),
              { label: '正在清空 AI 缓存', successMessage: '缓存已清空' }
            ).catch((err) => window.alert((err as Error).message));
          }}>{aiCacheProgress.running ? '清理中…' : '清空 AI 分析缓存'}</button>
        </div>
        <ActionProgress progress={aiCacheProgress.progress} />
      </div>

      <div className="ui-module mt-4 setting-section ui-alert--warn">
        <h2 className="ui-module-title"><span className="ui-code">PRIV</span>隐私说明</h2>
        <p style={{ fontSize: 14, lineHeight: 1.7 }}>{settings.privacyNotice}</p>
      </div>

    </div>
  );
}
