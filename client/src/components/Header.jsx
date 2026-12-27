import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../AuthContext.jsx';
import BrandMark from './BrandMark.jsx';
import NavGlyph from './NavGlyph.jsx';

function pageTitle(pathname, search = '') {
  const params = new URLSearchParams(search);
  if (pathname === '/') return params.get('feed') === 'following' ? '关注' : '推荐';
  if (pathname.startsWith('/post/')) return '帖子详情';
  if (pathname.startsWith('/profile/')) return '个人主页';
  if (pathname.startsWith('/messages/')) return '私聊';
  if (pathname === '/messages') return params.get('tab') === 'direct' ? '私聊' : '群聊';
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
  if (pathname === '/settings') return ({ display: '主题与外观', cache: '存储与缓存', account: '账号与隐私', about: '帮助与关于' })[params.get('tab') || 'display'];
  if (pathname === '/notifications') return '通知中心';
  if (pathname === '/favorites') return '我的收藏';
  if (pathname === '/admin') return '管理后台';
  if (pathname === '/login') return '登录';
  if (pathname === '/apply') return '申请加入';
  return '鹏墙';
}

const MENU_SECTIONS = [
  { title: '校园广场', items: [
    ['/', 'home', '推荐', 'feed-recommended'],
    ['/?feed=following', 'heart', '关注', 'feed-following'],
    ['/create', 'plus', '发布动态', 'create'],
    ['/activities', 'calendar', '校园活动', 'activities'],
  ]},
  { title: '社交互动', items: [
    ['/messages?tab=direct', 'message-circle', '私聊', 'direct'],
    ['/messages?tab=groups', 'users', '群聊', 'groups'],
    ['/friends', 'users', '好友', 'friends'],
    ['/nearby', 'location', '附近的人', 'nearby'],
  ]},
  { title: '我的服务', items: [
    ['/store', 'shopping-bag', '校园商店', 'store'],
    ['/wallet', 'wallet', '钱包', 'wallet'],
    ['/favorites', 'bookmark', '我的收藏', 'favorites'],
    ['/notifications', 'bell', '通知中心', 'notifications'],
  ]},
  { title: '校园与设置', items: [
    ['/about', 'info', '校园介绍', 'about'],
    ['/settings?tab=display', 'palette', '主题与外观', 'settings-display'],
    ['/settings?tab=cache', 'database', '存储与缓存', 'settings-cache'],
    ['/settings?tab=account', 'user-round-cog', '账号与隐私', 'settings-account'],
    ['/settings?tab=about', 'circle-help', '帮助与关于', 'settings-about'],
  ]},
];

const overlayStyle = {
  position: 'fixed', inset: 0, zIndex: 2147483000, display: 'flex',
  alignItems: 'stretch', background: 'rgba(8,13,24,.48)',
  pointerEvents: 'auto', touchAction: 'manipulation',
};
const drawerStyle = {
  position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column',
  width: 'min(304px,84vw)', maxWidth: 'calc(100vw - 28px)',
  height: '100vh', maxHeight: '100dvh', minHeight: 0,
  overflowX: 'hidden', overflowY: 'auto', overscrollBehavior: 'contain',
  boxSizing: 'border-box',
  padding: 'calc(17px + env(safe-area-inset-top)) 14px calc(14px + env(safe-area-inset-bottom))',
  color: 'var(--ink)', background: 'var(--paper)',
  borderRight: '1px solid var(--line)', borderRadius: '0 18px 18px 0',
  boxShadow: '12px 0 38px rgba(0,0,0,.22)',
  animation: 'nav-drawer-in .2s ease-out both',
  pointerEvents: 'auto', touchAction: 'pan-y',
};

export default function Header() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const profileTo = user ? `/profile/${user.uid}` : '/login';

  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="topbar-brand-button"
            aria-label="打开左侧导航栏" aria-controls="pengshan-main-drawer"
            aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}
            style={{ position: 'relative', zIndex: 130, pointerEvents: 'auto', touchAction: 'manipulation' }}>
            <span className="site-brand-mark"><BrandMark /></span>
          </button>
          <div className="topbar-heading">
            <strong>{pageTitle(location.pathname, location.search)}</strong>
            <small>石狮市鹏山实验学校</small>
          </div>
        </div>
        <Link to={location.pathname === '/' ? '/search?scope=posts' : location.pathname === '/store' ? '/search?scope=products' : '/search'}
          className="site-search-shortcut" aria-label="搜索"><NavGlyph name="search" /></Link>
      </header>

      {drawerOpen && (
        <div className="nav-drawer-layer" role="presentation" style={overlayStyle}
          onClick={() => setDrawerOpen(false)}
          onKeyDown={(event) => { if (event.key === 'Escape') setDrawerOpen(false); }}>
          <aside id="pengshan-main-drawer" className="nav-drawer" role="dialog"
            aria-modal="true" aria-label="主导航" style={drawerStyle}
            onClick={(event) => event.stopPropagation()}>
            <div className="nav-drawer-head" style={{ display:'flex', alignItems:'center', gap:10, padding:'0 3px 14px', marginBottom:12, borderBottom:'1px solid var(--line)' }}>
              <span className="site-brand-mark"><BrandMark /></span>
              <div className="site-brand-copy" style={{ flex:1, minWidth:0 }}>
                <strong>鹏墙</strong><small>石狮市鹏山实验学校</small>
              </div>
              <button type="button" className="nav-drawer-close" aria-label="关闭导航栏"
                onClick={() => setDrawerOpen(false)}
                style={{ width:36, height:36, flex:'0 0 36px', borderRadius:10, fontSize:22, lineHeight:1 }}>×</button>
            </div>
            <nav className="site-nav" aria-label="主菜单"
              style={{ display:'grid', gap:4, flex:1, alignContent:'start' }}>
              {MENU_SECTIONS.map((section) => (
                <section className="nav-menu-section" key={section.title} aria-label={section.title}
                  style={{ display:'grid', gap:3, marginBottom:9 }}>
                  <div className="nav-menu-section-title" style={{
                    padding:'8px 11px 4px', color:'var(--muted)', fontSize:10,
                    fontWeight:800, letterSpacing:'.12em', textTransform:'uppercase',
                  }}>{section.title}</div>
                  {section.items.map(([to, icon, label, key]) => {
                    const [targetPath] = to.split('?');
                    const params = new URLSearchParams(location.search);
                    let isActive = false;
                    if (key.startsWith('feed-')) {
                      const isFeedPage = location.pathname === '/' || location.pathname.startsWith('/post/');
                      const isFollowing = params.get('feed') === 'following';
                      isActive = isFeedPage && (key === 'feed-following' ? isFollowing : !isFollowing);
                    } else if (key === 'direct') {
                      isActive = location.pathname.startsWith('/messages/') || (location.pathname === '/messages' && params.get('tab') === 'direct');
                    } else if (key === 'groups') {
                      isActive = location.pathname.startsWith('/groups/') || (location.pathname === '/messages' && params.get('tab') !== 'direct');
                    } else if (key.startsWith('settings-')) {
                      isActive = location.pathname === '/settings' && (params.get('tab') || 'display') === key.slice('settings-'.length);
                    } else {
                      isActive = location.pathname === targetPath || (targetPath !== '/' && location.pathname.startsWith(`${targetPath}/`));
                    }
                    return (
                      <button key={to} type="button" className={`site-nav-link${isActive ? ' is-active' : ''}`}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => { navigate(to); setDrawerOpen(false); }}
                        style={{
                          display:'flex', alignItems:'center', gap:11, minHeight:43, width:'100%',
                          padding:'0 11px', border:0, borderRadius:13, textAlign:'left',
                          color:isActive ? 'var(--primary)' : 'var(--muted)',
                          background:isActive ? 'var(--primary-light)' : 'transparent',
                          fontSize:13, fontWeight:isActive ? 750 : 600,
                          cursor:'pointer', touchAction:'manipulation',
                          transition:'background .16s ease, color .16s ease, transform .12s ease',
                        }}>
                        <span className="site-nav-icon" style={{ width:22, flex:'0 0 22px', display:'grid', placeItems:'center' }}>
                          <NavGlyph name={icon} />
                        </span>
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </section>
              ))}
            </nav>
            <div className="site-sidebar-footer" style={{ marginTop:'auto', paddingTop:12, borderTop:'1px solid var(--line)' }}>
              <Link to={profileTo} className="site-account-link"
                onClick={() => setDrawerOpen(false)}
                style={{ display:'flex', alignItems:'center', gap:10, padding:8, color:'var(--ink)', textDecoration:'none' }}>
                <span className="site-account-avatar" style={{ width:36, height:36, flex:'0 0 36px', overflow:'hidden', borderRadius:'50%' }}>
                  {user?.avatar ? <img src={user.avatar} alt="" style={{ width:'100%', height:'100%', objectFit:'cover' }} /> : <NavGlyph name="user" />}
                </span>
                <span className="site-account-copy" style={{ display:'grid', minWidth:0, flex:1 }}>
                  <strong>{user?.nickname || user?.username || '登录 / 我的主页'}</strong>
                  <small>{user ? '查看个人主页' : '登录账号'}</small>
                </span>
                <span className="site-account-arrow">›</span>
              </Link>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
