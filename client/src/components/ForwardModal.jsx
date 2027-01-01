import { AppIcon } from './IconPicker.jsx';
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Portal from './Portal.jsx';

// 将帖子 / 主页转发到私信或群聊
export default function ForwardModal({ share, onClose, onDone, anchor }) {
  const [groups, setGroups] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [uid, setUid] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pos, setPos] = useState(null);

  // 有触发按钮位置时，浮层贴着点击处弹出，而不是固定在屏幕中间
  useEffect(() => {
    if (!anchor) return;
    const width = Math.min(330, window.innerWidth - 24);
    const left = Math.max(12, Math.min(anchor.left + anchor.width / 2 - width / 2, window.innerWidth - width - 12));
    const spaceBelow = window.innerHeight - anchor.bottom - 16;
    const spaceAbove = anchor.top - 16;
    const useBelow = spaceBelow >= 240 || spaceBelow >= spaceAbove;
    const top = useBelow
      ? anchor.bottom + 8
      : Math.max(12, anchor.top - Math.min(420, spaceAbove) - 8);
    setPos({ top, left, width, maxHeight: Math.min(420, window.innerHeight - top - 12) });
  }, [anchor]);

  useEffect(() => {
    api.getGroups().then(setGroups).catch(() => {});
    api.getConversations().then(setConversations).catch(() => {});
  }, []);

  const sendToGroup = async (group) => {
    setBusy(true);
    setError('');
    try {
      await api.sendGroupMessage(group.id, '', [], share);
      alert(`已转发到群聊「${group.name}」`);
      onDone?.();
      onClose();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const sendToUser = async (targetUid, nickname) => {
    const to = String(targetUid || '').trim();
    if (!to) { setError('请输入对方用户 ID'); return; }
    setBusy(true);
    setError('');
    try {
      await api.sendMessage(to, '', [], share);
      alert(`已转发给${nickname ? ` ${nickname}` : '对方'}`);
      onDone?.();
      onClose();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <Portal><div className={`modal-overlay ${anchor ? 'modal-anchored' : ''}`} onClick={onClose}>
      <div
        className="modal-card forward-modal"
        style={anchor && pos ? { top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight, overflowY: 'auto' } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-title">转发{share?.type === 'profile' ? '主页' : '帖子'}</div>
        <div className="modal-sub">选择一个群聊或私信发送</div>
        {error && <div className="form-error">{error}</div>}

        <div className="forward-section-title">群聊</div>
        <div className="forward-list">
          {groups.map((g) => (
            <button key={g.id} type="button" className="forward-item" disabled={busy} onClick={() => sendToGroup(g)}>
              <span className="forward-avatar">{g.is_all ? <AppIcon name="School" size={18}/> : <AppIcon name="Users" size={18}/>}</span>
              <span>{g.name}</span>
              <span className="forward-meta">{g.member_count} 人</span>
            </button>
          ))}
          {groups.length === 0 && <div className="muted">暂无群聊</div>}
        </div>

        <div className="forward-section-title">最近私信</div>
        <div className="forward-list">
          {conversations.map((c) => (
            <button key={c.uid} type="button" className="forward-item" disabled={busy}
              onClick={() => sendToUser(c.uid, c.nickname)}>
              <span className="forward-avatar">{c.avatar ? <img src={c.avatar} alt="" /> : (c.nickname || '?')[0]}</span>
              <span>{c.nickname || c.uid}</span>
            </button>
          ))}
          {conversations.length === 0 && <div className="muted">暂无最近私信</div>}
        </div>

        <div className="forward-section-title">输入用户 ID 转发</div>
        <div className="forward-uid-row">
          <input className="form-input" placeholder="对方用户 ID（个人主页可复制）" value={uid} onChange={(e) => setUid(e.target.value)} />
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => sendToUser(uid)}>发送</button>
        </div>

        <button type="button" className="btn btn-secondary btn-block" onClick={onClose}>取消</button>
      </div>
    </div></Portal>
  );
}
