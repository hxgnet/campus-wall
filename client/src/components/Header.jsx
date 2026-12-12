import { NavLink, Link, useLocation } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import { useEffect, useState } from 'react';
import BrandMark from './BrandMark.jsx';
import NavGlyph from './NavGlyph.jsx';

const NAV = [
  { to: '/', label: '校园广场', icon: 'home', end: true },
  { to: '/activities', label: '校园活动', icon: 'calendar' },
  { to: '/messages', label: '消息', icon: 'message' },
  { to: '/friends', label: '好友', icon: 'users' },
  { to: '/nearby', label: '附近的人', icon: 'location' },
  { to: '/wallet', label: '鹏币钱包', icon: 'wallet' },
  { to: '/about', label: '校园介绍', icon: 'info' },
  { to: '/settings', label: '设置', icon: 'settings' },
];

function pageTitle(pathname) {
  if (pathname === '/') return '校园广场';
  if (pathname.startsWith('/post/')) return '帖子详情';
  if (pathname.startsWith('/profile/')) return '个人主页';
  if (pathname.startsWith('/messages/')) return '聊天';
  if (pathname === '/messages') return '消息';
  if (pathname.startsWith('/groups/')) return '群聊';
  if (pathname === '/search') return '搜索';
  if (pathname === '/create') return '发布动态';
  if (pathname === '/activities') return '校园活动';
  if (pathname === '/friends') return '好友';
  if (pathname === '/nearby') return '附近的人';
  if (pathname === '/wallet' || pathname === '/pay') return '鹏币钱包';
  if (pathname === '/withdraw') return '提现';
  if (pathname === '/about') return '校园介绍';
  if (pathname === '/settings') return '设置';
  if (pathname === '/notifications') return '通知';
  if (pathname === '/favorites') return '我的收藏';
  if (pathname === '/admin') return '管理后台';
  if (pathname === '/login') return '登录';
  if (pathname === '/apply') return '申请加入';
  return '鹏墙';
}

export default function Header() {
  const { user } = useAuth();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const profileTo = user ? `/profile/${user.uid}` : '/login';

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="topbar-brand-button" onClick={() => setDrawerOpen(true)} aria-label="打开校园导航" aria-expanded={drawerOpen}>
            <span className="site-brand-mark"><BrandMark /></span>
          </button>
          <div className="topbar-heading">
            <strong>{pageTitle(location.pathname)}</strong>
            <small>石狮市鹏山实验学校</small>
          </div>
        </div>
        <Link to="/search" className="site-search-shortcut" aria-label="搜索"><NavGlyph name="search" /></Link>
      </header>

      {drawerOpen && (
        <div className="nav-drawer-layer">
          <button type="button" className="nav-drawer-scrim" aria-label="关闭导航菜单" onClick={() => setDrawerOpen(false)} />
          <aside className="nav-drawer" aria-label="校园导航菜单">
            <div className="nav-drawer-head">
              <span className="site-brand-mark"><BrandMark /></span>
              <span className="site-brand-copy"><strong>鹏墙</strong><small>石狮市鹏山实验学校</small></span>
              <button type="button" className="nav-drawer-close" onClick={() => setDrawerOpen(false)} aria-label="关闭">×</button>
            </div>
            <nav className="site-nav" aria-label="主导航">
              {NAV.map(item => <NavLink key={item.to} to={item.to} end={item.end}
                className={({isActive}) => `site-nav-link${isActive ? ' is-active' : ''}`}>
                <span className="site-nav-icon" aria-hidden="true"><NavGlyph name={item.icon} /></span><span>{item.label}</span>
              </NavLink>)}
            </nav>
            <div className="site-sidebar-footer">
              <Link to={profileTo} className="site-account-link" onClick={() => setDrawerOpen(false)}>
                <span className="site-account-avatar">{user?.avatar ? <img src={user.avatar} alt="" /> : '👤'}</span>
                <span className="site-account-copy"><strong>{user?.nickname || user?.username || (user ? '我的账号' : '登录账号')}</strong><small>{user ? '个人主页与资料' : '登录后使用完整功能'}</small></span>
                <span className="site-account-arrow">›</span>
              </Link>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
