import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { AppIcon } from '../components/IconPicker.jsx';
import { appAlert, appConfirm } from '../components/AppDialog.jsx';
import Portal from '../components/Portal.jsx';

const Avatar = ({ user, onClick }) => (
  <div className="avatar" style={{ cursor: onClick ? 'pointer' : 'default' }} onClick={onClick}>
    {user.avatar ? <img src={user.avatar} alt="" /> : (user.nickname || '?')[0]}
  </div>
);

export default function Friends() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading } = useAuth();
  const [friends, setFriends] = useState([]);
  const [friendsTab, setFriendsTab] = useState('relationships');
  const [bonds, setBonds] = useState([]);
  const [requests, setRequests] = useState([]);
  const [friendRequests, setFriendRequests] = useState([]);
  const [types, setTypes] = useState([]);
  const [picker, setPicker] = useState(null);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [f, b, r, o, fr] = await Promise.all([
      api.getFriends().catch(() => []),
      api.getIntimacy().catch(() => null),
      api.getIntimacyRequests().catch(() => []),
      api.getIntimacyOptions().catch(() => ({ types: [] })),
      api.getFriendRequests().catch(() => []),
    ]);
    setFriends(Array.isArray(f) ? f : []);
    setBonds(Array.isArray(b) ? b : (b ? [b] : []));
    setRequests(Array.isArray(r) ? r : []);
    setTypes(o?.types || []);
    setFriendRequests(Array.isArray(fr) ? fr : []);
  };

  useEffect(() => {
    if (loading) return;
    if (!user) { navigate('/login'); return; }
    load();
  }, [user?.uid, loading]);

  // 选择器打开时暂停「线上已更新自动刷新」，避免用户选到一半被重载
  useEffect(() => {
    if (!picker) return undefined;
    const prev = window.__appBusy;
    window.__appBusy = true;
    return () => { window.__appBusy = prev; };
  }, [picker]);

  // 从某人的主页点「绑亲密关系」跳过来时，自动打开选择器并预选对方
  useEffect(() => {
    const target = location.state?.bindTarget;
    if (!target || !friends.length || !types.length || bonds.some((b) => b.peer_uid === target)) return;
    const friend = friends.find((f) => f.uid === target);
    if (!friend) return;
    navigate(location.pathname, { replace: true, state: null });
    setChosen(types[0] || '');
    setPicker(friend);
  }, [location.state, friends, types, bonds]);

  const run = async (fn, okText) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await fn();
      if (okText) await appAlert(okText);
      await load();
      return result;
    } catch (e) {
      await appAlert(e.message || '操作失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  const openPicker = (friend) => {
    setChosen(types[0] || '');
    setPicker(friend);
  };

  const sendRequest = () => run(async () => {
    await api.requestIntimacy(picker.uid, chosen);
    setPicker(null);
  }, `已向 ${picker.nickname} 发出「${chosen}」绑定申请，等对方同意后就生效啦`);

  const accept = (r) => run(async () => {
    await api.acceptIntimacy(r.uid);
  }, `你和 ${r.nickname} 已绑定为「${r.relation_type}」💞`);

  const reject = (r) => run(async () => {
    await api.rejectIntimacy(r.uid);
  }, '已拒绝该申请');

  const removeBond = async (bond) => {
    const isPending = bond.status === 'pending' && bond.is_requester;
    const ok = await appConfirm(
      isPending
        ? `确定撤回发给 ${bond.peer_nickname} 的「${bond.relation_type}」申请吗？`
        : `解除后你们双方的主页徽章都会消失，且都能重新绑定。确定解除与 ${bond.peer_nickname} 的「${bond.relation_type}」关系吗？`,
      { okText: isPending ? '撤回申请' : '解除绑定', danger: !isPending }
    );
    if (!ok) return;
    await run(async () => {
      await api.removeIntimacy(bond.id);
    }, isPending ? '已撤回申请' : '已解除亲密关系');
  };

  if (!user) return null;

  return (
    <div className="page friends-page">
      <div className="container friends-container">
        <div className="friends-page-heading">
          <div><span className="page-eyebrow">CONNECTIONS · CAMPUS</span><h1 className="page-title" style={{ margin: 0 }}>好友与亲密关系</h1><p>管理好友请求，查看和维护已建立的关系。</p></div>
          <button className="btn btn-secondary" onClick={() => navigate('/notifications')}><AppIcon name="Bell" size={15}/> 通知</button>
        </div>
        <div className="friends-tabs" role="tablist" aria-label="好友页面分区">
          {[
            { id: 'relationships', label: '亲密关系', count: bonds.filter((b) => b.status === 'accepted').length },
            { id: 'requests', label: '申请', count: requests.length + friendRequests.length },
            { id: 'friends', label: '好友', count: friends.length },
          ].map((item) => (
            <button key={item.id} type="button" role="tab" aria-selected={friendsTab === item.id}
              className={friendsTab === item.id ? 'friends-tab active' : 'friends-tab'}
              onClick={() => setFriendsTab(item.id)}>
              {item.label}<span>{item.count}</span>
            </button>
          ))}
        </div>

        {friendsTab === 'relationships' && <section className="friends-panel">
        {/* 多重亲密关系 */}
        <div className="detail-card" style={{ marginBottom: 16 }}>
          <h3 style={{ fontSize: 15, marginBottom: 12 }}><AppIcon name="HeartHandshake" size={17}/> 我的亲密关系（{bonds.filter((b) => b.status === 'accepted').length}）</h3>
          <p style={{ fontSize: 13, color: 'var(--text-light)', lineHeight: 1.7, margin: '0 0 12px' }}>
            可以和多位好友建立不同的关系称呼，例如朋友、同桌、球友或学习搭子。每段关系都需要双方同意。
          </p>
          {bonds.filter((bond) => bond.status === 'accepted' || bond.is_requester).map((bond) => (
            <div key={bond.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--line)' }}>
              <Avatar user={{ nickname: bond.peer_nickname, avatar: bond.peer_avatar }}
                onClick={() => navigate(`/profile/${bond.peer_uid}`)} />
              <div style={{ flex: 1, minWidth: 140 }}>
                <div style={{ fontSize: 14, fontWeight: 700 }}>
                  {bond.peer_nickname}
                  <span className="profile-tag" style={{ marginLeft: 8, background: 'var(--primary)', color: '#fff', border: 'none' }}>
                    <AppIcon name="HeartHandshake" size={14}/> {bond.relation_type}
                  </span>
                </div>
                <div className="post-time">{bond.status === 'accepted' ? `绑定于 ${bond.decided_at?.slice(0, 10) || '—'}` : bond.is_requester ? '等待对方同意…' : '对方已向你发起申请'}</div>
              </div>
              {bond.status === 'accepted' && <button className="btn btn-secondary" onClick={() => navigate(`/messages/${bond.peer_uid}`)}>私信</button>}
              {!bond.is_requester && bond.status === 'pending' && <button className="btn btn-primary" disabled={busy} onClick={() => accept({ uid: bond.peer_uid, nickname: bond.peer_nickname, relation_type: bond.relation_type })}>同意</button>}
              <button className="btn btn-secondary" style={{ color: 'var(--danger)' }} disabled={busy} onClick={() => removeBond(bond)}>{bond.status === 'pending' && bond.is_requester ? '撤回' : '解除'}</button>
            </div>
          ))}
          {friends.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              {friends.filter((friend) => !bonds.some((b) => b.peer_uid === friend.uid && b.status !== 'rejected')).map((friend) => (
                <button key={friend.uid} className="btn btn-primary" disabled={busy} onClick={() => openPicker(friend)}>＋ 和 {friend.nickname} 建立关系</button>
              ))}
            </div>
          )}
          {!friends.length && <div className="post-time">先添加好友，之后就可以建立亲密关系。</div>}
        </div>

        </section>}

        {friendsTab === 'requests' && <section className="friends-panel">
        {/* 收到的绑定申请 */}
        {requests.length > 0 && (
          <>
            <h3 style={{ fontSize: 15, margin: '0 0 10px' }}><AppIcon name="Mail" size={17}/> 亲密关系申请</h3>
            {requests.map((r) => (
              <div key={r.id} className="admin-post">
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Avatar user={r} onClick={() => navigate(`/profile/${r.uid}`)} />
                  <div style={{ flex: 1, minWidth: 140 }}>
                    <div style={{ fontSize: 14 }}>
                      <strong>{r.nickname}</strong> 想和你成为「{r.relation_type}」
                    </div>
                    <div className="post-time">{r.created_at}</div>
                  </div>
                  <button className="btn btn-secondary" disabled={busy} onClick={() => reject(r)}>拒绝</button>
                  <button className="btn btn-primary" disabled={busy} onClick={() => accept(r)}>同意</button>
                </div>
              </div>
            ))}
          </>
        )}

        {/* 收到的好友申请 */}
        {friendRequests.length > 0 && (
          <>
            <h3 style={{ fontSize: 15, margin: '0 0 10px' }}><AppIcon name="UserPlus" size={17}/> 好友申请（{friendRequests.length}）</h3>
            {friendRequests.map((r) => (
              <div key={r.uid} className="admin-post">
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Avatar user={r} onClick={() => navigate('/profile/' + r.uid)} />
                  <div style={{ flex: 1, minWidth: 120 }}><strong>{r.nickname}</strong><div className="post-time">申请添加你为好友 · {r.created_at}</div></div>
                  <button className="btn btn-secondary" disabled={busy} onClick={() => run(() => api.removeFriend(r.uid), '已拒绝好友申请')}>拒绝</button>
                  <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api.acceptFriend(r.uid), '已添加好友')}>同意</button>
                </div>
              </div>
            ))}
          </>
        )}

        </section>}

        {friendsTab === 'friends' && <section className="friends-panel">
        {/* 好友列表 */}
        <h3 style={{ fontSize: 15, margin: '18px 0 10px' }}><AppIcon name="Users" size={17}/> 我的好友（{friends.length}）</h3>
        {friends.length === 0 ? (
          <div className="empty">
            <div className="empty-icon"><AppIcon name="Users" size={28}/></div>
            <div>还没有好友，去首页逛逛加个好友吧</div>
          </div>
        ) : friends.map((f) => (
          <div key={f.uid} className="admin-post">
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <Avatar user={f} onClick={() => navigate(`/profile/${f.uid}`)} />
              <div style={{ flex: 1, minWidth: 120, cursor: 'pointer' }} onClick={() => navigate(`/profile/${f.uid}`)}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{f.nickname}</div>
                <div className="post-time" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {f.bio || '这个人很神秘'}
                </div>
              </div>
              {!bonds.some((bond) => bond.peer_uid === f.uid && bond.status !== 'rejected') && (
                <button className="btn btn-primary" style={{ padding: '6px 12px' }} disabled={busy} onClick={() => openPicker(f)}>＋ 建立亲密关系</button>
              )}
              <button className="btn btn-secondary" style={{ padding: '6px 12px' }}
                onClick={() => navigate(`/messages/${f.uid}`)}>私信</button>
            </div>
          </div>
        ))}
        </section>}
      </div>

      {/* 关系类型选择器 */}
      {picker && (
        <Portal>
          <div className="modal-overlay app-dialog-overlay" onClick={() => setPicker(null)}>
            <div className="modal-card app-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">和 {picker.nickname} 绑定</div>
              <div className="app-dialog-message">自定义你们之间的关系名称，对方同意后会同时显示在双方主页。</div>
              <input className="form-input" value={chosen} maxLength={24} placeholder="例如：闺蜜、同桌、球友、学习搭子" onChange={(e) => setChosen(e.target.value)} style={{ width: '100%', marginBottom: 12 }} />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
                {types.map((t) => (
                  <button key={t} className={chosen === t ? 'btn btn-primary' : 'btn btn-secondary'}
                    style={{ padding: '7px 14px' }} onClick={() => setChosen(t)}>{t}</button>
                ))}
              </div>
              <div className="app-dialog-actions">
                <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setPicker(null)}>取消</button>
                <button className="btn btn-primary" style={{ flex: 1 }} disabled={busy || !chosen.trim()} onClick={sendRequest}>发送申请</button>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
}
