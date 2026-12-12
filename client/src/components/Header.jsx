import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import BrandMark from './BrandMark.jsx';
import NavGlyph from './NavGlyph.jsx';

const NAV = [
  { to: '/', label: '动态', icon: 'home', end: true },
  { to: '/activities', label: '校园活动', icon: 'calendar' },
  { to: '/messages', label: '消息', icon: 'message' },
  { to: '/friends', label: '好友', icon: 'users' },
  { to: '/nearby', label: '附近的人', icon: 'location' },
  { to: '/wallet', label: '鹏币钱包', icon: 'wallet' },
  { to: '/about', label: '校园介绍', icon: 'info' },
  { to: '/settings', label: '设置', icon: 'settings' },
];

export default function Header() {
  const { user } = useAuth();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const profileTo = user ? `/profile/${user.uid}` : '/login';
  const closeDrawer = () => setDrawerOpen(false);

  useEffect(() => { closeDrawer(); }, [location.pathname]);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event) => { if (event.key === 'Escape') closeDrawer(); };
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = oldOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen]);

  return <>
    <header className="site-header">
      <button className="mobile-menu-button" type="button" aria-label="打开导航菜单"
        aria-expanded={drawerOpen} onClick={() => setDrawerOpen(v => !v)}>
        <span></span><span></span><span></span>
      </button>
      <div className="site-brand">
        <Link to="/" className="site-brand-link" aria-label="鹏墙首页">
          <span className="site-brand-mark"><BrandMark /></span>
          <span className="site-brand-copy"><strong>鹏墙</strong><small>石狮市鹏山实验学校</small></span>
        </Link>
        <Link to="/search" className="site-search-shortcut" aria-label="搜索"><NavGlyph name="search" /></Link>
      </div>
    </header>
    {drawerOpen && createPortal(<div className="mobile-drawer-layer" role="presentation" onClick={closeDrawer}>
      <aside className="mobile-drawer" role="dialog" aria-modal="true" aria-label="导航菜单" onClick={e => e.stopPropagation()}>
        <div className="mobile-drawer-head">
          <span className="site-brand-mark"><BrandMark /></span>
          <span className="site-brand-copy"><strong>鹏墙</strong><small>石狮市鹏山实验学校</small></span>
          <button className="mobile-drawer-close" type="button" aria-label="关闭导航" onClick={closeDrawer}>×</button>
        </div>
        <nav className="site-nav" aria-label="主导航">
          {NAV.map(item => <NavLink key={item.to} to={item.to} end={item.end}
            onClick={closeDrawer}
            className={({isActive}) => `site-nav-link${isActive ? ' is-active' : ''}`}>
            <span className="site-nav-icon" aria-hidden="true"><NavGlyph name={item.icon} /></span><span>{item.label}</span>
          </NavLink>)}
        </nav>
        <div className="site-sidebar-footer">
          <Link to={profileTo} className="site-account-link" onClick={closeDrawer}>
            <span className="site-account-avatar">{user?.avatar ? <img src={user.avatar} alt="" /> : '👤'}</span>
            <span className="site-account-copy"><strong>{user?.nickname || user?.username || (user ? '我的账号' : '登录账号')}</strong><small>{user ? '个人主页与资料' : '登录后使用完整功能'}</small></span>
            <span className="site-account-arrow">›</span>
          </Link>
        </div>
      </aside>
    </div>, document.body)}
  </>;
}
