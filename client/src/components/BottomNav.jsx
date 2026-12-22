import { useCallback, useEffect, useState } from 'react';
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
  const [counts, setCounts] = useState({ messages: 0, notifications: 0 });
  const refreshCounts = useCallback(async () => {
    if (!user) { setCounts({ messages: 0, notifications: 0 }); return; }
    const [groups, conversations, notifications] = await Promise.allSettled([
      api.getGroups(), api.getConversations(), api.getUnreadCount(),
    ]);
    const groupCount = groups.status === 'fulfilled' && Array.isArray(groups.value)
      ? groups.value.reduce((sum, item) => sum + (Number(item.unread) || 0), 0) : 0;
    const directCount = conversations.status === 'fulfilled' && Array.isArray(conversations.value)
      ? conversations.value.reduce((sum, item) => sum + (Number(item.unread) || 0), 0) : 0;
    const notificationCount = notifications.status === 'fulfilled'
      ? Number(notifications.value?.count) || 0 : 0;
    setCounts({ messages: groupCount + directCount, notifications: notificationCount });
  }, [user]);

  useEffect(() => {
    refreshCounts();
    const timer = window.setInterval(refreshCounts, 15000);
    const onVisible = () => { if (document.visibilityState === 'visible') refreshCounts(); };
    const onChanged = () => refreshCounts();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('notifications-read', onChanged);
    window.addEventListener('messages-read', onChanged);
    window.addEventListener('message-sent', onChanged);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('notifications-read', onChanged);
      window.removeEventListener('messages-read', onChanged);
      window.removeEventListener('message-sent', onChanged);
    };
  }, [refreshCounts, location.pathname]);

  return <nav className="bottom-nav" aria-label="底部导航">
    <div className="bottom-nav-inner">
    {ITEMS.map(item => {
      let to = item.to;
      if (to === '/create' && !user) to = '/login';
      if (to === '/mine') to = user ? `/profile/${user.uid}` : '/login';
      const total = item.to === '/messages' ? counts.messages + counts.notifications : 0;
      return <NavLink key={item.label} to={to} end={item.end}
        className={({isActive}) => `bottom-nav-item${isActive ? ' active' : ''}${item.primary ? ' bottom-nav-primary' : ''}`}>
        <span className="bottom-nav-icon"><NavGlyph name={item.icon}/>
          {total > 0 && <span className="bottom-nav-badge">{total > 99 ? '99+' : total}</span>}
        </span><span className="bottom-nav-label">{item.label}</span>
      </NavLink>;
    })}
  </div></nav>;
}
