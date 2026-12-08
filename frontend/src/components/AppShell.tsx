import { Link, Outlet, useLocation } from 'react-router-dom';
import { enabledPlugins, usePlugins } from '../plugins';
import { buildNavGroups, isGroupLinkActive, isInGroup, isLeafActive, leafKey, type NavGroup, type NavLeaf } from './navConfig';

function LeafLink({ leaf, pathname, search }: { leaf: NavLeaf; pathname: string; search: string }) {
  const active = isLeafActive(leaf, pathname, search);
  const to = leaf.to as string;
  return (
    <Link to={to} className={`nav-item nav-item--sub${leaf.line ? ' nav-item--line' : ''}${active ? ' nav-item--active' : ''}`} aria-current={active ? 'page' : undefined}>
      {leaf.icon ? <span aria-hidden="true">{leaf.icon}</span> : <span className="nav-bullet" aria-hidden="true" />}
      <span>{leaf.label}</span>
    </Link>
  );
}

function GroupMain({ group, active }: { group: NavGroup; active: boolean }) {
  const body = (
    <>
      <span aria-hidden="true">{group.icon}</span>
      <span>{group.label}</span>
      <span className="nav-item-code">{group.code}</span>
    </>
  );
  if (group.pending || !group.to) {
    return (
      <div className="nav-item nav-item--pending" title="尚未实现" aria-disabled="true">
        {body}
        <span className="nav-pending-tag">待建</span>
      </div>
    );
  }
  return (
    <Link to={group.to} className={`nav-item${active ? ' nav-item--active' : ''}`} aria-current={active ? 'page' : undefined}>
      {body}
    </Link>
  );
}

function Group({ group, pathname, search }: { group: NavGroup; pathname: string; search: string }) {
  const hasLink = Boolean(group.to) && !group.pending;
  const mainActive = hasLink && isGroupLinkActive(group, pathname, search);
  return (
    <div className="nav-group">
      {hasLink || group.pending ? (
        <GroupMain group={group} active={mainActive} />
      ) : (
        <div className="nav-group-head"><span className="nav-group-code">{group.code}</span><span>{group.label}</span></div>
      )}
      {group.items && (
        <div className="nav-sub">
          {group.items
            .filter((leaf) => !leaf.line || isInGroup(group, pathname))
            .map((leaf) => <LeafLink key={leafKey(leaf)} leaf={leaf} pathname={pathname} search={search} />)}
        </div>
      )}
    </div>
  );
}

export default function AppShell() {
  const { pathname, search } = useLocation();
  const plugins = usePlugins();
  const groups = buildNavGroups(enabledPlugins(plugins));
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="sidebar-logo">
            <img src="/favicon.svg" alt="OPC 一人公司" width="44" height="44" />
          </div>
          <div>
            <div className="sidebar-title">OPC 一人公司</div>
            <div className="sidebar-sub">ONE-PERSON COMPANY</div>
          </div>
        </div>
        <nav className="sidebar-nav" aria-label="主导航">
          {groups.map((g) => <Group key={g.code} group={g} pathname={pathname} search={search} />)}
        </nav>
        <div className="sidebar-foot" aria-live="polite">
          {plugins.demo && <div className="sidebar-foot-badge sidebar-foot-badge--demo">演示数据</div>}
          <div className="sidebar-foot-badge">SYSTEM OK</div>
          <div className="sidebar-foot-text">本地运行 · 数据仅存本机</div>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
