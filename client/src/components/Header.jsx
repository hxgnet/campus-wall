import { Link, useLocation } from 'react-router-dom';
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
  return (
    <header className="topbar">
      <div className="topbar-left">
        <span className="topbar-brand-button" aria-hidden="true">
          <span className="site-brand-mark"><BrandMark /></span>
        </span>
        <div className="topbar-heading">
          <strong>{pageTitle(location.pathname)}</strong>
          <small>石狮市鹏山实验学校</small>
        </div>
      </div>
      <Link to="/search" className="site-search-shortcut" aria-label="搜索"><NavGlyph name="search" /></Link>
    </header>
  );
}
