import { AppIcon } from '../components/IconPicker.jsx';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import Portal from '../components/Portal.jsx';
import { useCachedQuery } from '../queryCache.js';

export default function MessagesHub() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [messageTab, setMessageTab] = useState(() => searchParams.get('tab') === 'direct' ? 'direct' : 'groups');
  const changeMessageTab = (tab) => {
    setMessageTab(tab);
    const next = new URLSearchParams(searchParams);
    if (tab === 'direct') next.set('tab', 'direct');
    else next.set('tab', 'groups');
    setSearchParams(next, { replace: true });
  };
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const groupsQuery = useCachedQuery('hub:groups', () => api.getGroups(), { enabled: !!user });
  const conversationsQuery = useCachedQuery('hub:conversations', () => api.getConversations(), { enabled: !!user });
  const groups = groupsQuery.data || [];
  const conversations = conversationsQuery.data || [];
  const [showCreate, setShowCreate] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [members, setMembers] = useState('');
  const [groupAvatar, setGroupAvatar] = useState('');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notificationUnread, setNotificationUnread] = useState(0);

  useEffect(() => { setMessageTab(searchParams.get('tab') === 'direct' ? 'direct' : 'groups'); }, [searchParams]);

  const load = () => {
    groupsQuery.reload();
    conversationsQuery.reload();
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user) { navigate('/login'); return; }
  }, [user, authLoading, navigate]);

  useEffect(() => {
    if (!user) { setNotificationUnread(0); return; }
    let active = true;
    const refresh = () => api.getUnreadCount()
      .then((result) => { if (active) setNotificationUnread(Number(result?.count) || 0); })
      .catch(() => {});
    refresh();
    const timer = window.setInterval(refresh, 15000);
    const onRead = () => refresh();
    window.addEventListener('notifications-read', onRead);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('notifications-read', onRead);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user]);

  const createGroup = async (e) => {
    e.preventDefault();
    if (!groupName.trim()) { setError('请输入群名称'); return; }
    setBusy(true);
    setError('');
    try {
      const uids = members.split(/[\s,，]+/).map((s) => s.trim()).filter(Boolean);
      const r = await api.createGroup(groupName.trim(), uids, groupAvatar);
      setShowCreate(false);
      setGroupName('');
      setMembers('');
      setGroupAvatar('');
      load();
      navigate(`/groups/${r.id}`);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const uploadAvatar = async (file) => {
    if (!file) return;
    setAvatarBusy(true);
    setError('');
    try {
      const up = await api.uploadMedia([file]);
      const item = up.files?.[0];
      if (!item) throw new Error('上传失败');
      setGroupAvatar(item.url);
    } catch (err) { setError(err.message); }
    finally { setAvatarBusy(false); }
  };

  return (
    <div className="page messages-hub-page">
      <div className="container messages-hub-container">
        <button className="back-btn hub-notification-link" onClick={() => navigate('/notifications')}>← 通知{notificationUnread > 0 && <span className="hub-notification-badge">{notificationUnread > 99 ? '99+' : notificationUnread}</span>}</button>
        <div className="hub-head">
          <div className="hub-heading-copy"><span className="hub-eyebrow">MESSAGES · CAMPUS WALL</span><h1 className="page-title" style={{ margin: 0 }}>消息</h1><p>私信和群聊都在这里继续。</p></div>
          <button className="btn btn-primary" onClick={() => setShowCreate(true)}>＋ 创建群聊</button>
        </div>
        <div className="messages-tabs" role="tablist" aria-label="消息类型">
          <button type="button" role="tab" aria-selected={messageTab === 'groups'}
            className={messageTab === 'groups' ? 'messages-tab active' : 'messages-tab'}
            onClick={() => changeMessageTab('groups')}>群聊<span>{groups.length}</span></button>
          <button type="button" role="tab" aria-selected={messageTab === 'direct'}
            className={messageTab === 'direct' ? 'messages-tab active' : 'messages-tab'}
            onClick={() => changeMessageTab('direct')}>私信<span>{conversations.length}</span></button>
        </div>

        {messageTab === 'groups' && <section className="hub-section hub-group-section">
          <div className="hub-section-heading"><div><span className="hub-section-kicker">GROUPS</span><div className="hub-section-title">群聊</div></div><span className="hub-section-count">{groups.length}</span></div>
          <div className="hub-list">
            {groups.map((g) => (
              <button key={g.id} className="hub-item" onClick={() => navigate(`/groups/${g.id}`)}>
                <span className="hub-avatar">
                  {g.avatar ? <img src={g.avatar} alt="" /> : (g.is_all ? <AppIcon name="School" size={20}/> : <AppIcon name="Users" size={20}/>)}
                </span>
                <span className="hub-body">
                  <span className="hub-name">
                    {g.name}
                    {!!g.unread && <span className="unread-dot">{g.unread > 99 ? '99+' : g.unread}</span>}
                  </span>
                  <span className="hub-meta">
                    {g.last_content || (g.last_share_type ? '[分享内容]' : g.last_media ? '[图片/视频/语音]' : '还没有消息')}
                    {g.member_count ? ` · ${g.member_count} 人` : ''}
                  </span>
                </span>
                <span className="hub-time">{g.last_time || ''}</span>
              </button>
            ))}
            {groupsQuery.error && <div className="form-error" role="alert">群聊加载失败：{groupsQuery.error.message} <button type="button" className="link-btn" onClick={groupsQuery.reload}>重试</button></div>}
            {!groupsQuery.error && groupsQuery.loading && groups.length === 0 && <div className="muted">正在加载群聊...</div>}
            {!groupsQuery.error && !groupsQuery.loading && groups.length === 0 && <div className="muted">暂无群聊</div>}
          </div>
        </section>}

        {messageTab === 'direct' && <section className="hub-section hub-direct-section">
          <div className="hub-section-heading"><div><span className="hub-section-kicker">DIRECT MESSAGES</span><div className="hub-section-title">私信</div></div><span className="hub-section-count">{conversations.length}</span></div>
          <div className="hub-list">
            {conversations.map((c) => (
              <button key={c.uid} className="hub-item" onClick={() => navigate(`/messages/${c.uid}`)}>
                <span className="hub-avatar">
                  {c.avatar ? <img src={c.avatar} alt="" /> : (c.nickname || c.uid || '?')[0]}
                </span>
                <span className="hub-body">
                  <span className="hub-name">
                    {c.nickname || c.uid}
                    {!!c.unread && <span className="unread-dot">{c.unread > 99 ? '99+' : c.unread}</span>}
                  </span>
                  <span className="hub-meta">{c.last_content || '暂无消息'}</span>
                </span>
                <span className="hub-time">{c.last_time || ''}</span>
              </button>
            ))}
            {conversationsQuery.error && <div className="form-error" role="alert">私信列表加载失败：{conversationsQuery.error.message} <button type="button" className="link-btn" onClick={conversationsQuery.reload}>重试</button></div>}
            {!conversationsQuery.error && conversationsQuery.loading && conversations.length === 0 && <div className="muted">正在加载私信...</div>}
            {!conversationsQuery.error && !conversationsQuery.loading && conversations.length === 0 && <div className="muted hub-empty">暂无私信，去同学主页发起聊天吧</div>}
          </div>
        </section>}
      </div>

      {showCreate && (
        <Portal><div className="modal-overlay" onClick={() => setShowCreate(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">创建群聊</div>
            <div className="modal-sub">群主默认是你，创建后可在群里发消息、发红包</div>
            {error && <div className="form-error">{error}</div>}
            <form onSubmit={createGroup}>
              <div className="form-group">
                <label className="form-label">群名称</label>
                <input className="form-input" value={groupName} onChange={(e) => setGroupName(e.target.value)} maxLength={30} placeholder="例如：高三（1）班交流群" />
              </div>
              <div className="form-group">
                <label className="form-label">群头像（可选）</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span className="avatar" style={{ width: 56, height: 56, fontSize: 22 }}>
                    {groupAvatar ? <img src={groupAvatar} alt="" /> : <AppIcon name="Users" size={20}/>}
                  </span>
                  <label className="btn btn-secondary" style={{ cursor: 'pointer', padding: '8px 14px' }}>
                    {avatarBusy ? '上传中...' : '选择图片'}
                    <input
                      type="file"
                      accept="image/*"
                      hidden
                      disabled={avatarBusy}
                      onChange={(e) => { uploadAvatar(e.target.files[0]); e.target.value = ''; }}
                    />
                  </label>
                  {groupAvatar && (
                    <button type="button" className="reply-link" onClick={() => setGroupAvatar('')}>移除</button>
                  )}
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">邀请成员（可选，填写用户 ID，用空格或逗号分隔）</label>
                <input className="form-input" value={members} onChange={(e) => setMembers(e.target.value)} placeholder="用户 ID" />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowCreate(false)}>取消</button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={busy}>{busy ? '创建中...' : '创建'}</button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
