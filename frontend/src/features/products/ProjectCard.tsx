import { useState } from 'react';
import { api } from '../../api/client';
import type { ProjectView } from '../../types';
import { buildWeeklyPayload, channelStatItems, emptyForm, formatLeadsPerHour, formatVisitRate, hoursProgress, localDay, scheduleLabel, taskLabel, weekLabel } from './projectPresentation';

const FIELDS: Array<{ key: 'posts' | 'hours' | 'impressions' | 'visits' | 'leads'; label: string; hint: string }> = [
  { key: 'posts', label: '发布条数', hint: '这一周发了几条笔记' },
  { key: 'hours', label: '制作工时', hint: '小时，可以填小数' },
  { key: 'impressions', label: '曝光', hint: '笔记的总曝光（后台数据）' },
  { key: 'visits', label: '产品有效访问', hint: '从小红书来、真正点进产品/工作流页面的访问' },
  { key: 'leads', label: '有效咨询', hint: '愿意付费搭建或购买的询盘' },
];

export default function ProjectCard({ project, onChanged }: { project: ProjectView; onChanged: (p: ProjectView) => void }) {
  const [form, setForm] = useState(emptyForm(localDay()));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const hp = hoursProgress(project);

  const submit = async () => {
    const { body, error: bad } = buildWeeklyPayload(form);
    if (!body) {
      setError(bad ?? '');
      return;
    }
    setSaving(true);
    setError('');
    try {
      onChanged(await api.recordProjectWeekly(project.id, body));
      setForm({ ...emptyForm(form.date) });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ceo-project">
      <div className="ceo-project-head">
        <div>
          <strong className="ceo-project-name">{project.name}</strong>
          <div className="nb-muted">{project.positioning}　·　{scheduleLabel(project.schedule, project.weeks)}　·　{taskLabel(project.tasks)}</div>
        </div>
        <div className="ceo-actions">
          {project.links.project && <a className="nb-btn pf-small" href={project.links.project} target="_blank" rel="noreferrer">项目页</a>}
          {project.links.epic && <a className="nb-btn pf-small" href={project.links.epic} target="_blank" rel="noreferrer">任务</a>}
          {project.links.decision && <a className="nb-btn pf-small" href={project.links.decision} target="_blank" rel="noreferrer">决策</a>}
        </div>
      </div>

      {project.alerts.length > 0 && (
        <ul className="ceo-alerts">
          {project.alerts.map((a) => <li key={a.text} className={`ceo-alert ceo-alert--${a.level}`}>{a.level === 'bad' ? '！' : a.level === 'warn' ? '△' : '·'} {a.text}</li>)}
        </ul>
      )}

      {project.channelStats && (
        <div className="ceo-stat ceo-channel">
          <span>{project.channelStats.source} · 近 7 日（自动读取于 {project.channelStats.date}）{project.channelStats.period ? ` · ${project.channelStats.period}` : ''}</span>
          <strong>{channelStatItems(project.channelStats).map((i) => `${i.label} ${i.value}`).join('　·　')}</strong>
          {project.channelStats.impressions != null && (
            <button className="nb-btn pf-small ceo-fill" onClick={() => setForm({ ...form, impressions: String(project.channelStats!.impressions) })}>把曝光 {project.channelStats.impressions.toLocaleString('en-US')} 填进下面的表单</button>
          )}
        </div>
      )}

      <div className="ceo-project-grid">
        <div className="ceo-stat"><span>有效线索效率</span><strong>{formatLeadsPerHour(project.ratios.leadsPerHour)}</strong><em>有效咨询 ÷ 制作小时</em></div>
        <div className="ceo-stat"><span>产品导流效率</span><strong>{formatVisitRate(project.ratios.visitRate)}</strong><em>产品有效访问 ÷ 曝光</em></div>
        <div className="ceo-stat">
          <span>前 {project.hoursBudgetWeeks} 周工时 / 上限 {project.hoursBudget} 小时</span>
          <strong>{project.totals.hours} 小时</strong>
          <div className="ceo-bar"><div className={`ceo-bar-fill ceo-bar-fill--${hp.tone}`} style={{ width: `${hp.pct}%` }} /></div>
        </div>
        <div className="ceo-stat"><span>累计</span><strong>发布 {project.totals.posts} 条 · 曝光 {project.totals.impressions} · 访问 {project.totals.visits} · 咨询 {project.totals.leads}</strong><em>每周计划 {project.postsPerWeek} 条</em></div>
      </div>

      {project.weekly.length > 0 && (
        <div className="oc-table-wrap">
          <table className="oc-table ceo-table">
            <thead><tr><th>周</th><th>发布</th><th>工时</th><th>曝光</th><th>产品访问</th><th>咨询</th><th>备注</th></tr></thead>
            <tbody>
              {project.weekly.map((w) => (
                <tr key={w.weekStart}>
                  <td className="oc-mono">{weekLabel(w.weekStart)}</td>
                  <td className={w.posts < project.postsPerWeek ? 'ceo-tone--warn' : ''}>{w.posts}</td>
                  <td>{w.hours}</td><td>{w.impressions}</td><td>{w.visits}</td><td>{w.leads}</td>
                  <td className="nb-muted">{w.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="ceo-note-form">
        <div className="ceo-weekly-row">
          <label className="ceo-field"><span>哪一周（填这周里任意一天）</span><input className="nb-input" type="date" value={form.date} max={localDay()} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
          {FIELDS.map((f) => (
            <label key={f.key} className="ceo-field" title={f.hint}>
              <span>{f.label}</span>
              <input className="nb-input" inputMode="decimal" placeholder="—" value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
            </label>
          ))}
          <label className="ceo-field ceo-field--wide"><span>备注（可选）</span><input className="nb-input" maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
          <button className="nb-btn nb-btn--primary" disabled={saving} onClick={() => void submit()}>{saving ? '保存中…' : '录入这一周'}</button>
        </div>
        {error && <div className="ui-alert ui-alert--error">{error}</div>}
        <p className="nb-muted oc-note">只填你有的数字就行，没填的保持原值。同一周再录入会覆盖填了的那几项。</p>
      </div>
    </div>
  );
}
