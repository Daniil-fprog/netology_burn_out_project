import { useLayoutEffect, useState } from 'react';
import { Dropdown, Grid, Select } from 'antd';
import {
  DownOutlined, ExperimentOutlined, HomeOutlined, LeftOutlined, LogoutOutlined, RightOutlined,
} from '@ant-design/icons';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import BrandMark from '../components/BrandMark';
import Reminder from '../components/Reminder';
import { TourProvider } from '../components/SiteTour';
import { usePreferences } from '../Preferences';
import { sections } from '../routes';
import { useSession, ROLE_LABELS } from '../session/SessionContext';
import { API_MODE } from '../api/http';
import { hasSurveyChanges } from '../surveys/drafts';
import { APP_NAME, APP_TAGLINE } from '../brand';

const DEMO_LOGINS = { teacher: 'teacher', director: 'director', head: 'head', group_head: 'group_head', system_admin: 'admin' };
const COLLAPSE_KEY = 'menu_collapsed';
const initials = (name) => name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function DevBanner() {
  const { role, login } = useSession();
  const navigate = useNavigate();
  return (
    <div className="dev-banner">
      <ExperimentOutlined />
      <span className="dev-banner-text">Режим заглушек · войти как:</span>
      <Select
        size="small"
        value={role}
        style={{ minWidth: 180 }}
        onChange={async (r) => { await login(DEMO_LOGINS[r], 'demo'); navigate('/'); }}
        options={Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }))}
      />
    </div>
  );
}

function SchoolPicker({ dark, compact }) {
  const { schools, school, setSchoolId } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const changeSchool = ({ key }) => {
    if (key === school.id) return;
    if (pathname === '/my/surveys' && hasSurveyChanges() && !window.confirm('Ответы ещё не отправлены. Они останутся в этой вкладке для прежней школы. Сменить школу?')) return;
    setSchoolId(key);
    if (pathname.startsWith('/analytics/teachers')) navigate('/analytics/teachers', { replace: true });
    if (pathname === '/schools') navigate('/schools', { replace: true });
    if (pathname.startsWith('/history')) navigate('/history', { replace: true });
  };
  if (!school) return null;
  const many = schools.length > 1;
  const body = (
    <button type="button" className={`school-pick${dark ? ' school-pick--dark' : ''}${compact ? ' school-pick--compact' : ''}`} disabled={!many} title={school.name} aria-label={compact ? `Школа: ${school.name}` : undefined}>
      <HomeOutlined aria-hidden />
      {!compact && (
        <span className="school-pick-text">
          <span className="school-pick-label">Школа</span>
          <span className="school-pick-name">{school.name}</span>
        </span>
      )}
      {many && !compact && <DownOutlined className="school-pick-arrow" aria-hidden />}
    </button>
  );
  if (!many) return body;
  return (
    <Dropdown
      trigger={['click']}
      menu={{ items: schools.map((s) => ({ key: s.id, label: s.name })), selectable: true, selectedKeys: [school.id], onClick: changeSchool }}
    >
      {body}
    </Dropdown>
  );
}

function UserMenu({ collapsed }) {
  const { user, roleLabel, school, logout } = useSession();
  const [open, setOpen] = useState(false);
  return (
    <Dropdown
      trigger={['click']}
      open={open}
      onOpenChange={setOpen}
      placement={collapsed ? 'topLeft' : 'top'}
      popupRender={() => (
        <div className="user-menu">
          <div className="user-menu-head">
            <span className="avatar avatar--lg" aria-hidden>{initials(user.name)}</span>
            <span className="user-menu-who">
              <b>{user.name}</b>
              <span>{roleLabel}</span>
              {school && <span>{school.name}</span>}
              <span className="user-menu-login">{user.login}</span>
            </span>
          </div>
          <Link to="/profile" className="user-menu-item" onClick={() => setOpen(false)}>Профиль и настройки</Link>
          <button type="button" className="user-menu-item" onClick={() => { setOpen(false); logout(); }}>
            <LogoutOutlined aria-hidden /> Выйти из аккаунта
          </button>
        </div>
      )}
    >
      <button type="button" className={`side-user${open ? ' side-user--open' : ''}`} aria-label={`Профиль: ${user.name}, ${roleLabel}`} title={user.name}>
        <span className="avatar" aria-hidden>{initials(user.name)}</span>
        <span className="side-user-text">
          <span className="side-user-name">{user.name}</span>
          <span className="side-user-role">{roleLabel}</span>
        </span>
      </button>
    </Dropdown>
  );
}

function Sidebar({ items, collapsed, onToggle, openSection }) {
  const main = items.filter((s) => s.group !== 'ref');
  const ref = items.filter((s) => s.group === 'ref');
  const link = (s) => (
    <NavLink key={s.key} to={s.path} onClick={openSection}
      className={({ isActive }) => `side-link${isActive ? ' side-link--on' : ''}`} title={collapsed ? s.label : undefined}>
      <span className="side-link-icon" aria-hidden>{s.icon}</span>
      <span className="side-link-label">{s.label}</span>
    </NavLink>
  );
  return (
    <div className="side-wrap">
    <aside className={`side${collapsed ? ' side--collapsed' : ''}`}>
      <div className="side-brand">
        <BrandMark />
        <span className="side-brand-text">
          <span className="side-brand-name">{APP_NAME}</span>
          <span className="side-brand-tag">{APP_TAGLINE}</span>
        </span>
      </div>
      <SchoolPicker dark compact={collapsed} />
      <nav aria-label="Разделы" className="side-nav">
        {ref.length > 0 && <span className="side-group">Разделы</span>}
        {main.map(link)}
        {ref.length > 0 && <span className="side-group">Справочники</span>}
        {ref.map(link)}
      </nav>
      <div className="side-foot">
        <UserMenu collapsed={collapsed} />
      </div>
    </aside>
    <button type="button" className="side-collapse" onClick={onToggle} aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'} aria-expanded={!collapsed} title={collapsed ? 'Развернуть меню' : 'Свернуть меню'}>
      {collapsed ? <RightOutlined /> : <LeftOutlined />}
    </button>
    </div>
  );
}

function MobileTop({ extra }) {
  const { user, roleLabel, logout } = useSession();
  const navigate = useNavigate();
  return (
    <header className="m-top">
      <BrandMark small />
      <span className="m-top-text">
        <span className="m-top-name">{APP_NAME}</span>
        <SchoolPicker dark compact={false} />
      </span>
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'profile', label: 'Профиль и настройки', onClick: () => navigate('/profile') },
            { key: 'who', label: <span>{user.name}<br /><span className="muted" style={{ fontSize: 13 }}>{roleLabel}</span></span>, disabled: true },
            { type: 'divider' },
            ...extra.map((s) => ({ key: s.key, icon: s.icon, label: s.label, onClick: () => navigate(s.path) })),
            ...(extra.length ? [{ type: 'divider' }] : []),
            { key: 'logout', icon: <LogoutOutlined />, label: 'Выйти', onClick: logout },
          ],
        }}
      >
        <button type="button" className="m-top-user" aria-label={`Профиль: ${user.name}, ${roleLabel}`}>
          <span className="avatar">{initials(user.name)}</span>
        </button>
      </Dropdown>
    </header>
  );
}

function TabBar({ items, openSection }) {
  return (
    <nav className="tabbar" aria-label="Разделы" style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}>
      {items.map((s) => (
        <NavLink key={s.key} to={s.path} onClick={openSection}
          className={({ isActive }) => `tab${isActive ? ' tab--on' : ''}`}>
          <span className="tab-icon" aria-hidden>{s.icon}</span>
          <span className="tab-label">{s.short ?? s.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

export default function AppLayout({ openSection }) {
  const { role, school, teacherId } = useSession();
  const { settings } = usePreferences();
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname, school?.id]);
  const desktop = Grid.useBreakpoint().lg;
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
  });
  const toggle = () => setCollapsed((c) => {
    try { localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1'); } catch { /* приватный режим */ }
    return !c;
  });
  const archived = role === 'teacher' && school?.archived;
  const items = sections.filter((s) => s.roles.includes(role) && !(archived && ['my-workload', 'my-surveys'].includes(s.key)))
    .map((s) => role === 'teacher' && s.key === 'schools' ? { ...s, label: 'Моя школа' } : s);
  const siderW = collapsed ? 76 : 248;
  const main = items.filter((s) => s.group !== 'ref');
  const tabs = (main.length > 3 ? main : items).filter((s) => !(role === 'teacher' && s.key === 'schools')).slice(0, 5);
  const extra = items.filter((s) => !tabs.includes(s));

  return (
    <div className="shell" style={{ '--sider-w': desktop ? `${siderW}px` : '0px', '--tabbar-h': desktop ? '0px' : 'calc(64px + env(safe-area-inset-bottom, 0px))' }}>
      {desktop && <Sidebar items={items} collapsed={collapsed} onToggle={toggle} openSection={openSection} />}
      <div className="shell-main">
        {API_MODE === 'mock' && <DevBanner />}
        {!desktop && <MobileTop extra={extra} />}
        <main className="shell-content">
          {archived && <div className="info-banner" style={{ margin: 16 }}>Архив школы. Для ввода данных выберите текущую школу.</div>}
          {!archived && settings.remind && role === 'teacher' && teacherId && <Reminder />}
          <TourProvider key={school?.id} enabled role={role} archived={archived}>
            <Outlet />
          </TourProvider>
        </main>
      </div>
      {!desktop && <TabBar items={tabs} openSection={openSection} />}
    </div>
  );
}
