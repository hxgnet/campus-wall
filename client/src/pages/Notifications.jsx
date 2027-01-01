import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { AppIcon } from '../components/IconPicker.jsx';
import { loadLocalNotifications, saveLocalNotifications } from '../notificationHistory.js';
import { isCacheEnabled } from '../queryCache.js';

const TYPE_TEXT = {
  like: '赞了',
  comment: '评论了',
  comment_reply: '回复了',
  follow: '关注了',
  system: '',
  friend_request: '请求添加你为好友',
  mutual_follow_prompt: '与你互相关注了',
  intimacy_request: '想和你绑定亲密关系',
  message: '给你发来一条私信',
};
const TYPE_ICON = {
  like: 'Heart', comment: 'MessageCircle', comment_reply: 'Reply', follow: 'UserPlus',
  system: 'Megaphone', friend_request: 'Users', mutual_follow_prompt: 'Handshake', intimacy_request: 'HeartHandshake', message: 'Mail',
};

export default function Notifications() {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [list, setList] = useState([]);
  const [notificationTab, setNotificationTab] = useState('activity');
  const [requests, setRequests] = useState([]);
  const [intimacyRequests, setIntimacyRequests] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [loadingData, setLoadingData] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');

  const loadAll = async () => {
    if (user?.uid && isCacheEnabled('notifications')) {
      const cached = await loadLocalNotifications(user.uid);
      if (cached.length) {
        setList(cached);
        setHasLoaded(true);
      }
    }
    setLoadingData(true);
    setLoadError('');
    const labels = ['通知', '好友申请', '亲密关系申请', '私信列表'];
    const results = await Promise.allSettled([
      api.getNotifications(),
      api.getFriendRequests(),
      api.getIntimacyRequests(),
      api.getConversations(),
    ]);
    const setters = [setList, setRequests, setIntimacyRequests, setConversations];
    const errors = [];
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        const value = Array.isArray(result.value) ? result.value : [];
        setters[index](value);
        if (index === 0 && user?.uid && isCacheEnabled('notifications')) {
          void saveLocalNotifications(user.uid, value);
        }
      } else {
        errors.push(`${labels[index]}加载失败：${result.reason?.message || '网络异常'}`);
      }
    });
    // 只有通知本身成功加载后才标记已读，避免失败时清除未读提示。
    if (results[0].status === 'fulfilled') {
      try {
        await api.markAllRead();
        const readNotifications = (Array.isArray(results[0].value) ? results[0].value : []).map((item) => ({ ...item, is_read: true }));
        setList(readNotifications);
        if (user?.uid && isCacheEnabled('notifications')) void saveLocalNotifications(user.uid, readNotifications);
        window.dispatchEvent(new Event('notifications-read'));
      } catch (error) {
        errors.push(`标记已读失败：${error.message || '网络异常'}`);
      }
    }
    setLoadError(errors.join('；'));
    setHasLoaded(true);
    setLoadingData(false);
  };

  useEffect(() => {
    if (loading) return;
    if (!user) { navigate('/login'); return; }
    void loadAll();
  }, [user, loading, navigate]);

  const accept = async (uid) => {
    try {
      await api.acceptFriend(uid);
      setRequests((prev) => prev.filter((r) => r.uid !== uid));
      loadAll();
    } catch (e) { alert(e.message); }
  };

  const becomeFriend = async (uid) => {
    try {
      const result = await api.requestFriend(uid);
      alert(result?.status === 'accepted' ? '已成为好友！' : '好友申请已发送，等待对方同意。');
      await loadAll();
    } catch (e) { alert(e.message || '好友申请发送失败'); }
  };

  const acceptIntimacy = async (r) => {
    try {
      await api.acceptIntimacy(r.uid);
      setIntimacyRequests((prev) => prev.filter((x) => x.uid !== r.uid));
      loadAll();
    } catch (e) { alert(e.message); }
  };

  const rejectIntimacy = async (r) => {
    try {
      await api.rejectIntimacy(r.uid);
      setIntimacyRequests((prev) => prev.filter((x) => x.uid !== r.uid));
    } catch (e) { alert(e.message); }
  };

  const openNotification = (n) => {
    if (n.type === 'message' && n.from_user) { navigate(`/messages/${n.from_user}`); return; }
    if (n.type === 'intimacy_request') { navigate('/friends'); return; }
    if (n.type === 'system' || n.type === 'friend_request') return;
    if (n.post_id) navigate(`/post/${n.post_id}`);
  };

  if (!user) return null;

  return (
    <div className="page notifications-page">
      <div className="container notifications-container">
        <div className="notifications-page-heading">
          <div><span className="page-eyebrow">UPDATES · CAMPUS WALL</span><h1 className="page-title" style={{ margin: 0 }}>通知</h1><p>好友请求、私信和社区动态都在这里提醒你。</p></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" disabled={loadingData} onClick={() => void loadAll()}>{loadingData ? '刷新中...' : '↻ 刷新'}</button>
            <button className="btn btn-secondary" onClick={() => navigate('/messages')}><AppIcon name="MessageCircle" size={16}/> 私信中心</button>
          </div>
        </div>

        {loadingData && !hasLoaded && <div className="muted" role="status">正在加载通知和消息...</div>}
        {loadError && <div className="form-error" role="alert" style={{ marginBottom: 12 }}>{loadError} <button type="button" className="link-btn" disabled={loadingData} onClick={() => void loadAll()}>重试</button></div>} 
        <div className="notification-tabs" role="tablist" aria-label="通知分区">
          {[
            { id: 'activity', label: '动态通知', count: list.length },
            { id: 'requests', label: '申请', count: requests.length + intimacyRequests.length },
            { id: 'messages', label: '私信', count: conversations.length },
          ].map((item) => (
            <button key={item.id} type="button" role="tab" aria-selected={notificationTab === item.id}
              className={notificationTab === item.id ? 'notification-tab active' : 'notification-tab'}
              onClick={() => setNotificationTab(item.id)}>
              {item.label}<span>{item.count}</span>
            </button>
          ))}
        </div>


        {notificationTab === 'requests' && <>
        {requests.length > 0 && (
          <>
            <h3 style={{ fontSize: 15, marginBottom: 10 }}>好友请求</h3>
            {requests.map((r) => (
              <div key={r.uid} className="admin-post">
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <span><AppIcon name="Users" size={22}/></span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 14 }}><strong>{r.nickname}</strong> 请求添加你为好友</div>
                    <div className="post-time">{r.created_at}</div>
                  </div>
                  <button className="btn btn-primary" style={{ padding: '6px 14px' }} onClick={() => accept(r.uid)}>同意</button>
                </div>
              </div>
            ))}
          </>
        )}

        {intimacyRequests.length > 0 && (
          <>
            <h3 style={{ fontSize: 15, margin: '16px 0 10px' }}><AppIcon name="HeartHandshake" size={17}/> 亲密关系申请</h3>
            {intimacyRequests.map((r) => (
              <div key={r.id} className="admin-post">
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span><AppIcon name="HeartHandshake" size={22}/></span>
                  <div style={{ flex: 1, minWidth: 140 }}>
                    <div style={{ fontSize: 14 }}>
                      <strong>{r.nickname}</strong> 想和你成为「{r.relation_type}」
                    </div>
                    <div className="post-time">{r.created_at} · 需双方同意，每人仅限一个</div>
                  </div>
                  <button className="btn btn-secondary" style={{ padding: '6px 14px' }} onClick={() => rejectIntimacy(r)}>拒绝</button>
                  <button className="btn btn-primary" style={{ padding: '6px 14px' }} onClick={() => acceptIntimacy(r)}>同意</button>
                </div>
              </div>
            ))}
          </>
        )}

        {requests.length === 0 && intimacyRequests.length === 0 && <div className="empty"><div className="empty-icon">✓</div><div>暂无待处理申请</div></div>}
        </>}

        {notificationTab === 'messages' && <>
        {conversations.length > 0 && (
          <>
            <h3 style={{ fontSize: 15, margin: '16px 0 10px' }}>私信</h3>
            {conversations.map((c) => (
              <div key={c.uid} className="admin-post" style={{ cursor: 'pointer' }} onClick={() => navigate(`/messages/${c.uid}`)}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <div className="avatar">{c.avatar ? <img src={c.avatar} alt="" /> : (c.nickname || '?')[0]}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <strong>{c.nickname || c.uid}</strong>
                      {c.unread > 0 && <span className="anon-badge">{c.unread} 条未读</span>}
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--text-light)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.last_content}</div>
                  </div>
                  <span className="post-time">{c.last_time}</span>
                </div>
              </div>
            ))}
          </>
        )}

        {!loadingData && hasLoaded && notificationTab === 'messages' && conversations.length === 0 && <div className="empty"><div className="empty-icon"><AppIcon name="Mail" size={28}/></div><div>暂无私信会话</div></div>}
        </>}

        {notificationTab === 'activity' && (
        !loadingData && hasLoaded && !loadError && list.length === 0 ? (
          <div className="empty"><div className="empty-icon"><AppIcon name="Bell" size={28}/></div><div>暂无通知</div></div>
        ) : list.map((n) => (
          <div key={n.id} className="admin-post notif-card" style={{ cursor: (n.type === 'system' || n.type === 'friend_request' || n.type === 'mutual_follow_prompt' || n.type === 'intimacy_request' || n.post_id || n.type === 'message') ? 'pointer' : 'default' }} onClick={() => openNotification(n)}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <span><AppIcon name={TYPE_ICON[n.type] || 'Bell'} size={22}/></span>
              {n.image && (
                <img src={n.image} alt="" className="notif-image" onClick={(e) => e.stopPropagation()} />
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                {n.badge_text && (
                  <span className="notif-big-badge" style={{ background: n.badge_color || 'var(--primary)' }}>{n.badge_text}</span>
                )}
                <div style={{ fontSize: 14 }}>
                  <strong>{n.type === 'system' ? '系统通知' : (n.from_nickname || n.from_user || '匿名同学')}</strong>
                  {TYPE_TEXT[n.type] && <span> {TYPE_TEXT[n.type]}</span>}
                  {n.content && <span style={{ color: 'var(--text-light)' }}>：{n.content}</span>}
                </div>
                <div className="post-time">{n.created_at}</div>
              </div>
              {n.type === 'friend_request' && n.from_user && (
                <button className="btn btn-primary" style={{ padding: '6px 14px' }} onClick={(e) => { e.stopPropagation(); accept(n.from_user); }}>同意</button>
              )}
              {n.type === 'mutual_follow_prompt' && n.from_user && (
                <button className="btn btn-primary" style={{ padding: '6px 14px' }} onClick={(e) => { e.stopPropagation(); becomeFriend(n.from_user); }}>成为好友</button>
              )}
              {n.type === 'intimacy_request' && (
                <button className="btn btn-primary" style={{ padding: '6px 14px' }} onClick={(e) => { e.stopPropagation(); navigate('/friends'); }}>去处理</button>
              )}
              {!n.is_read && <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--primary)' }} />}
            </div>
          </div>
        ))
        )}
      </div>
    </div>
  );
}
