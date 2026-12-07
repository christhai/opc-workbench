import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import type { SkillEntry, SkillsOverview } from '../../types';
import { agentLabel, agoText, changeDetail, driftText, formatDate, latestChangeLine, recency, versionLabel } from './skillsPresentation';

function SkillRow({ skill, open, onToggle, now }: { skill: SkillEntry; open: boolean; onToggle: () => void; now: number }) {
  const drift = driftText(skill);
  const rec = recency(skill.lastModified, now);
  return (
    <Fragment>
      <tr className={`sk-row sk-row--${rec}`} onClick={onToggle}>
        <td>
          <strong className="oc-mono">{skill.name}</strong>
          <div className="nb-muted sk-source">{skill.sourceLabel}</div>
        </td>
        <td className="sk-version">
          <strong>{versionLabel(skill)}</strong>
          {skill.rev && <div className="oc-mono nb-muted" title="内容指纹：文件有任何改动这个值就会变">#{skill.rev}</div>}
        </td>
        <td className="sk-desc" title={skill.description}>{skill.description || '（SKILL.md 里没有说明）'}</td>
        <td className="sk-when">
          {formatDate(skill.lastModified)}
          <div className="nb-muted">{agoText(skill.lastModified, now)}</div>
        </td>
        <td className="sk-change">
          {latestChangeLine(skill, now)}
          {drift && <div className="sk-drift" title="同一个技能在几个 agent 的工作区里各有一份，内容不一样">⚠ {drift}</div>}
        </td>
        <td className="oc-num" title={skill.usedByJobs.map((j) => j.name).join('\n') || '没有定时任务用到'}>{skill.usedByJobs.length || '—'}</td>
        <td>{skill.agents.map((a) => <span key={a} className="nb-badge sk-agent">{agentLabel(a)}</span>)}</td>
      </tr>
      {open && (
        <tr className="sk-detail">
          <td colSpan={7}>
            <div className="sk-detail-grid">
              <div>
                <h4>副本（{skill.copies.length}）</h4>
                <ul>
                  {skill.copies.map((c) => (
                    <li key={c.agent}>
                      <strong>{agentLabel(c.agent)}</strong> · {c.rev ? `#${c.rev} · ` : ''}{c.fileCount} 个文件 · 改于 {formatDate(c.lastModified)}
                      <div className="oc-mono nb-muted sk-path">{c.path}</div>
                    </li>
                  ))}
                </ul>
                {skill.scripts.length > 0 && <p className="nb-muted">脚本：{skill.scripts.join('、')}</p>}
              </div>
              <div>
                <h4>近两周改过的文件</h4>
                {skill.recentFiles.length === 0 ? <p className="nb-muted">没有</p> : (
                  <ul>{skill.recentFiles.map((f) => <li key={f.path}><span className="oc-mono">{f.path}</span> <span className="nb-muted">{formatDate(f.at)}</span></li>)}</ul>
                )}
                <h4>变更记录（工作台发现的）</h4>
                {skill.changes.length === 0 ? <p className="nb-muted">还没有记录。工作台从第一次打开这页开始记基线，之后每次内容变了都会记一条。</p> : (
                  <ul>
                    {skill.changes.map((c) => (
                      <li key={`${c.at}-${c.toRev}`} title={changeDetail(c).join('\n')}>
                        <span className="oc-mono">{formatDate(c.at)}</span> · {agentLabel(c.agent)} · <span className="oc-mono">#{c.fromRev} → #{c.toRev}</span>
                        <div className="nb-muted">{c.summary}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h4>用到它的定时任务</h4>
                {skill.usedByJobs.length === 0 ? <p className="nb-muted">没有（只在对话里被调用）</p> : <ul>{skill.usedByJobs.map((j) => <li key={j.id}>{j.name}</li>)}</ul>}
              </div>
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

export default function SkillsPanel() {
  const [data, setData] = useState<SkillsOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [showThird, setShowThird] = useState(false);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      setData(await api.getOpenclawSkills(refresh));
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

  const own = useMemo(() => data?.skills.filter((s) => s.kind === 'own') ?? [], [data]);
  const third = useMemo(() => data?.skills.filter((s) => s.kind === 'third-party') ?? [], [data]);
  const now = data ? Date.parse(data.generatedAt) : Date.now();

  return (
    <div className="ui-module sk-panel">
      <div className="ui-module-head">
        <h2 className="ui-module-title"><span className="ui-code">S-07</span>自定义Skills</h2>
        <button className="nb-btn pf-small" onClick={() => void load(true)} disabled={loading}>{loading ? '读取中…' : '重新扫描'}</button>
      </div>
      {error && <div className="ui-alert ui-alert--error">{error}</div>}
      {data && (
        <>
          <p className="nb-muted oc-note">
            共 {data.totals.own} 个自己写的技能 · 近 7 天有改动 <strong>{data.totals.changedLast7d}</strong> 个
            {data.totals.drift > 0 && <> · <span className="sk-drift">{data.totals.drift} 个有副本不一致</span></>}
            。版本号来自 SKILL.md / _meta.json，没标版本的用 <span className="oc-mono">#指纹</span> 区分（内容一变就变）。点一行看详情。
          </p>
          <div className="oc-table-wrap">
            <table className="oc-table sk-table">
              <thead><tr><th>技能</th><th>版本</th><th>它是干什么的</th><th>最近修改</th><th>最近改了什么</th><th title="用到它的启用中的定时任务数">任务</th><th>在哪个 agent</th></tr></thead>
              <tbody>
                {own.map((s) => <SkillRow key={s.name} skill={s} now={now} open={open === s.name} onToggle={() => setOpen(open === s.name ? null : s.name)} />)}
              </tbody>
            </table>
          </div>
          {third.length > 0 && (
            <>
              <label className="oc-check sk-third-toggle">
                <input type="checkbox" checked={showThird} onChange={(e) => setShowThird(e.target.checked)} /> 同时显示第三方 / 官方安装的技能（{third.length} 个，不是自己写的）
              </label>
              {showThird && (
                <div className="oc-table-wrap">
                  <table className="oc-table sk-table">
                    <thead><tr><th>技能</th><th>版本</th><th>它是干什么的</th><th>最近修改</th><th>最近改了什么</th><th>任务</th><th>在哪个 agent</th></tr></thead>
                    <tbody>
                      {third.map((s) => <SkillRow key={s.name} skill={s} now={now} open={open === s.name} onToggle={() => setOpen(open === s.name ? null : s.name)} />)}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
      {!data && loading && <div className="empty-state"><p>正在扫描技能目录…</p></div>}
    </div>
  );
}
