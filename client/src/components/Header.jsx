import { Link, NavLink, useLocation } from 'react-router-dom';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../AuthContext.jsx';
import BrandMark from './BrandMark.jsx';
import NavGlyph from './NavGlyph.jsx';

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
  if (pathname === '/store') return '表情包商店';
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

const MENU = [
  ['/', 'home', '校园广场'],
  ['/store', 'shopping-bag', '校园商店'],
  ['/activities', 'calendar', '校园活动'],
  ['/create', 'plus', '发布动态'],
  ['/messages', 'message', '消息'],
  ['/friends', 'users', '好友'],
  ['/nearby', 'location', '附近的人'],
  ['/wallet', 'wallet', '鹏币钱包'],
  ['/favorites', 'info', '我的收藏'],
  ['/notifications', 'info', '通知'],
  ['/about', 'info', '校园介绍'],
  ['/settings', 'settings', '设置'],
];

export default function Header() {
  const { user } = useAuth();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const profileTo = user ? `/profile/${user.uid}` : '/login';
  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="topbar-brand-button" aria-label="打开左侧导航栏" aria-expanded={drawerOpen} onClick={() => setDrawerOpen((open) => !open)}>
            <span className="site-brand-mark"><BrandMark /></span>
          </button>
          <div className="topbar-heading">
            <strong>{pageTitle(location.pathname)}</strong>
            <small>石狮市鹏山实验学校</small>
          </div>
        </div>
        <Link to={location.pathname === '/' ? '/search?scope=posts' : location.pathname === '/store' ? '/search?scope=products' : '/search'} className="site-search-shortcut" aria-label="搜索"><NavGlyph name="search" /></Link>
      </header>
      {drawerOpen && createPortal(
        <div className="nav-drawer-layer" role="presentation" onKeyDown={(event) => { if (event.key === 'Escape') setDrawerOpen(false); }}>
          <button type="button" className="nav-drawer-scrim" aria-label="关闭导航栏" onClick={() => setDrawerOpen(false)} />
          <aside className="nav-drawer" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="主导航">
            <div className="nav-drawer-head">
              <span className="site-brand-mark"><BrandMark /></span>
              <div className="site-brand-copy"><strong>鹏墙</strong><small>石狮市鹏山实验学校</small></div>
              <button type="button" className="nav-drawer-close" aria-label="关闭" onClick={() => setDrawerOpen(false)}>×</button>
            </div>
            <nav className="site-nav">
              {MENU.map(([to, icon, label]) => (
                <NavLink key={to} to={to} end={to === '/'} className={({isActive}) => `site-nav-link${isActive ? ' is-active' : ''}`} onClick={() => setDrawerOpen(false)}>
                  <span className="site-nav-icon"><NavGlyph name={icon} /></span><span>{label}</span>
                </NavLink>
              ))}
            </nav>
            <div className="site-sidebar-footer">
              <Link to={profileTo} className="site-account-link" onClick={() => setDrawerOpen(false)}>
                <span className="site-account-avatar">{user?.avatar ? <img src={user.avatar} alt="" /> : <NavGlyph name="user" />}</span>
                <span className="site-account-copy"><strong>{user?.nickname || user?.username || '登录 / 我的主页'}</strong><small>{user ? '查看个人主页' : '登录账号'}</small></span>
                <span className="site-account-arrow">›</span>
              </Link>
            </div>
          </aside>
        </div>,
        document.body
      )}
    </>
  );
}
