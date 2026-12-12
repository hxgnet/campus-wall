import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import { api } from '../api.js';
import NavGlyph from './NavGlyph.jsx';

const ITEMS = [
  { to: '/', label: '首页', icon: 'home', end: true },
  { to: '/activities', label: '活动', icon: 'calendar' },
  { to: '/create', label: '发帖', icon: 'plus', primary: true },
  { to: '/messages', label: '消息', icon: 'message' },
  { to: '/mine', label: '我的', icon: 'user' },
];

export default function BottomNav() {
  const { user } = useAuth();
  const location = useLocation();
  const [unread, setUnread] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    if (!user) { setUnread(0); return; }
    if (location.pathname === '/messages') { setUnread(0); return; }
    api.getUnreadCount().then(d => setUnread(d.count)).catch(() => {});
  }, [user, location.pathname]);
  useEffect(() => {
    const clear = () => setUnread(0);
    window.addEventListener('notifications-read', clear);
    return () => window.removeEventListener('notifications-read', clear);
  }, []);
  // 向下滚动时自动收起，向上滚动时恢复；输入框聚焦时收起，避免挡住编辑和操作。
  useEffect(() => {
    let lastY = window.scrollY;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        const y = window.scrollY;
        if (Math.abs(y - lastY) > 8) {
          if (y > lastY + 8 && y > 100) setCollapsed(true);
          else if (y < lastY - 8) setCollapsed(false);
          lastY = y;
        }
        raf = 0;
      });
    };
    const onFocusIn = (event) => {
      const el = event.target;
      if (el && (el.matches('input,textarea,select,[contenteditable="true"]'))) setCollapsed(true);
    };
    const onFocusOut = () => {
      window.setTimeout(() => {
        const el = document.activeElement;
        if (!el || !el.matches('input,textarea,select,[contenteditable="true"]')) setCollapsed(false);
      }, 120);
    };
    const scrollRoot = document.querySelector('.app-main') || window;
    scrollRoot.addEventListener('scroll', onScroll, { passive: true });
    if (scrollRoot !== window) window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      scrollRoot.removeEventListener('scroll', onScroll);
      if (scrollRoot !== window) window.removeEventListener('scroll', onScroll);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);
  return <nav className={`bottom-nav${collapsed ? ' bottom-nav-collapsed' : ''}`} aria-label="底部导航">
    <button type="button" className="bottom-nav-collapse-toggle" aria-label={collapsed ? '展开底部导航' : '收起底部导航'} onClick={() => setCollapsed(value => !value)}>{collapsed ? '⌃' : '⌄'}</button>
    <div className="bottom-nav-inner">
    {ITEMS.map(item => {
      let to = item.to;
      if (to === '/create' && !user) to = '/login';
      if (to === '/mine') to = user ? `/profile/${user.uid}` : '/login';
      return <NavLink key={item.label} to={to} end={item.end}
        className={({isActive}) => `bottom-nav-item${isActive ? ' active' : ''}${item.primary ? ' bottom-nav-primary' : ''}`}>
        <span className="bottom-nav-icon"><NavGlyph name={item.icon}/>
          {item.to === '/messages' && unread > 0 && <span className="bottom-nav-badge">{unread > 99 ? '99+' : unread}</span>}
        </span><span className="bottom-nav-label">{item.label}</span>
      </NavLink>;
    })}
  </div></nav>;
}
