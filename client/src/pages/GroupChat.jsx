import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { AppIcon } from '../components/IconPicker.jsx';
import MediaView from '../components/MediaView.jsx';
import StickerPicker from '../components/StickerPicker.jsx';
import RecordButton from '../components/RecordButton.jsx';
import Portal from '../components/Portal.jsx';
import AgreementModal from '../components/AgreementModal.jsx';
import { appConfirm } from '../components/AppDialog.jsx';
import { makeQueryKey, useCachedQuery, getCachedQueryData } from '../queryCache.js';
import { loadChatMessages, saveChatMessages, mergeChatMessages, migrateLegacyChatCache } from '../chatHistory.js';

export default function GroupChat() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [input, setInput] = useState('');
  const [pending, setPending] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [showSticker, setShowSticker] = useState(false);
  const [showPacket, setShowPacket] = useState(false);
  const [packetTotal, setPacketTotal] = useState('');
  const [packetCount, setPacketCount] = useState('');
  const [packetNote, setPacketNote] = useState('恭喜发财，大吉大利');
  const [packetPwd, setPacketPwd] = useState('');
  const [actionMsg, setActionMsg] = useState(null);
  const [quoteMsg, setQuoteMsg] = useState(null);
  const [showAgreement, setShowAgreement] = useState(false);
  const [coins, setCoins] = useState(null);
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const [showMembers, setShowMembers] = useState(false);
  const [inviteInput, setInviteInput] = useState('');
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberError, setMemberError] = useState('');
  const [joinRequests, setJoinRequests] = useState([]);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinMsg, setJoinMsg] = useState('');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const chatBoxRef = useRef(null);

  // 群资料与历史消息走本地缓存：进入时先秒开上次内容，再后台静默刷新
  const groupQuery = useCachedQuery(
    makeQueryKey('group', { id }),
    () => api.getGroup(id),
    { enabled: !!user }
  );
  const messagesQuery = useCachedQuery(
    makeQueryKey('group-messages', { id }),
    () => api.getGroupMessages(id),
    { enabled: !!user, persist: false }
  );
  const legacyCachedMessagesRef = useRef(getCachedQueryData(makeQueryKey('group-messages', { id })));
  const group = groupQuery.data?.group || null;
  const members = groupQuery.data?.members || [];
  const messages = messagesQuery.data || [];
  const cachedMessagesRef = useRef(Array.isArray(messagesQuery.data) ? messagesQuery.data : []);
  const lastSyncedMessageIdRef = useRef(0);
  cachedMessagesRef.current = Array.isArray(messagesQuery.data) ? messagesQuery.data : [];
  const loading = authLoading || groupQuery.loading || messagesQuery.loading;
  const isOwner = !!group && !group.is_all && group.owner_uid === user?.uid;
  const isMember = groupQuery.data?.isMember !== false;
  const joinStatus = groupQuery.data?.joinStatus || null;

  const loadMessages = async () => {
    await migrateLegacyChatCache(user?.uid).catch(() => {});
    const indexedLocal = await loadChatMessages(user?.uid, 'group', id);
    // 迁移旧版本 useCachedQuery(localStorage) 中仍存在的群消息，避免升级后出现空历史。
    const legacyCached = Array.isArray(legacyCachedMessagesRef.current) ? legacyCachedMessagesRef.current : cachedMessagesRef.current;
    const local = mergeChatMessages(indexedLocal, legacyCached);
    if (local.length) await saveChatMessages(user?.uid, 'group', id, local);
    const localMaxId = local.reduce((max, message) => Math.max(max, Number(message.id) || 0), 0);
    const afterId = Math.max(lastSyncedMessageIdRef.current, localMaxId);
    let remote = await api.getGroupMessages(id, afterId);
    const localById = new Map(local.map((m) => [String(m.id), m]));
    const recoverable = remote.filter((m) => {
      const cached = localById.get(String(m.id));
      return m.body_pruned_at && !m.recalled && cached &&
        ((cached.content || '') || (Array.isArray(cached.media) && cached.media.length) || cached.share_type);
    });
    if (recoverable.length) {
      const restored = await api.restoreGroupMessages(id, recoverable.map((m) => {
        const cached = localById.get(String(m.id));
        return { id: m.id, content: cached.content || '', media: cached.media || [],
          share_type: cached.share_type || null, share_id: cached.share_id || null };
      })).catch(() => ({ restored: 0 }));
      if (restored?.restored > 0) remote = await api.getGroupMessages(id);
    }
    const merged = mergeChatMessages(remote, local);
    const saved = await saveChatMessages(user?.uid, 'group', id, merged);
    if (saved) {
      const ids = remote.filter((m) => !m.body_pruned_at).map((m) => m.id);
      if (ids.length) api.ackGroupMessageStorage(id, ids).catch(() => {});
    }
    lastSyncedMessageIdRef.current = merged.reduce((max, message) => Math.max(max, Number(message.id) || 0), afterId);
    messagesQuery.updateData(merged);
    api.markGroupRead(id).catch(() => {});
    return merged;
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user) { navigate('/login'); return; }
    api.getCoins().then((c) => setCoins(c.coins)).catch(() => {});
  }, [user, authLoading, navigate]);

  useEffect(() => {
    if (!user) return undefined;
    loadMessages().catch(() => {});
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try { await loadMessages(); setPollError(''); }
      catch (pollErr) { setPollError(pollErr?.message || '群聊消息刷新失败，请检查网络后重试'); }
    }, 15000);
    return () => clearInterval(timer);
  }, [id, user?.uid]);

  useEffect(() => {
    const box = chatBoxRef.current;
    if (!box) return undefined;
    let secondFrame = 0;
    const firstFrame = requestAnimationFrame(() => {
      box.scrollTop = box.scrollHeight;
      secondFrame = requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
    });
    return () => { cancelAnimationFrame(firstFrame); if (secondFrame) cancelAnimationFrame(secondFrame); };
  }, [messages]);

  const uploadFiles = async (files) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const up = await api.uploadMedia(Array.from(files));
      setPending((prev) => [...prev, ...(up.files || [])]);
    } catch (e) { alert(e.message); }
    finally { setUploading(false); }
  };

  const send = async (e) => {
    e?.preventDefault();
    if (sending) return;
    if (!input.trim() && pending.length === 0) return;
    setSending(true);
    try {
      await api.sendGroupMessage(id, input.trim(), pending, null, quoteMsg ? quoteMsg.id : null);
      setInput('');
      setPending([]);
      setQuoteMsg(null);
      setShowSticker(false);
      await loadMessages();
    } catch (err) { alert(err.message); }
    finally { setSending(false); }
  };

  const recall = async () => {
    if (!actionMsg) return;
    try {
      await api.recallGroupMessage(id, actionMsg.id);
      setActionMsg(null);
      await loadMessages();
    } catch (e) { alert(e.message); }
  };

  const quoteText = (m) => (m.quote_recalled ? '消息已撤回' : (m.quote_content || '[图片/表情]'));

  // 语音：第二次点击结束录音后直接上传并发送
  const sendVoice = async (file) => {
    if (!file || sending) return;
    setSending(true);
    setUploading(true);
    try {
      const up = await api.uploadMedia([file]);
      if (!up.files || up.files.length === 0) return;
      await api.sendGroupMessage(id, '', up.files);
      await loadMessages();
    } catch (err) { alert(err.message); }
    finally { setSending(false); setUploading(false); }
  };

  const claim = async (packetId) => {
    try {
      const r = await api.claimRedPacket(packetId);
      setCoins(r.coins);
      alert(r.already ? `你已领取过该红包（${r.amount} 鹏币）` : `抢到 ${r.amount} 鹏币！`);
      await loadMessages();
    } catch (e) { alert(e.message); }
  };

  const sendPacket = async (e) => {
    e.preventDefault();
    setError('');
    const total = Number(packetTotal);
    const count = Number(packetCount);
    const packetFee = Math.max(1, Math.ceil(total * 0.01));
    if (!Number.isInteger(total) || total <= 0) { setError('请输入正确的红包总鹏币'); return; }
    if (!Number.isInteger(count) || count <= 0) { setError('请输入正确的红包个数'); return; }
    if (!/^\d{6}$/.test(packetPwd)) { setError('请输入 6 位数字支付密码（可在「我的 → 钱包」设置）'); return; }
    if (coins != null && coins < total + packetFee) { setError(`余额不足：红包 ${total} + 1% 税费 ${packetFee}，共需 ${total + packetFee} 鹏币`); return; }
    try {
      await api.createRedPacket(id, total, count, packetNote, packetPwd);
      setShowPacket(false);
      setPacketTotal('');
      setPacketCount('');
      setPacketPwd('');
      const c = await api.getCoins();
      setCoins(c.coins);
      await loadMessages();
    } catch (err) { setError(err.message); }
  };

  const leave = async () => {
    const tip = isOwner
      ? '确定退出该群聊吗？群主将自动转交给最早加入的成员；若无其他成员，群聊会直接解散。'
      : '确定退出该群聊吗？';
    if (!(await appConfirm(tip))) return;
    try {
      await api.leaveGroup(id);
      navigate('/messages');
    } catch (e) { alert(e.message); }
  };

  const invite = async (e) => {
    e.preventDefault();
    const uids = inviteInput.split(/[\s,，;；]+/).map((s) => s.trim()).filter(Boolean);
    if (uids.length === 0) { setMemberError('请输入要邀请的用户 UID'); return; }
    setMemberBusy(true);
    setMemberError('');
    try {
      const r = await api.inviteGroupMembers(id, uids);
      setInviteInput('');
      await groupQuery.reload();
      alert(`已邀请 ${r.added.length} 位成员加入群聊`);
    } catch (err) { setMemberError(err.message); }
    finally { setMemberBusy(false); }
  };

  const kick = async (uid) => {
    if (!(await appConfirm('确定将该成员移出群聊吗？'))) return;
    setMemberBusy(true);
    setMemberError('');
    try {
      await api.kickGroupMember(id, uid);
      await groupQuery.reload();
    } catch (err) { setMemberError(err.message); }
    finally { setMemberBusy(false); }
  };

  const dissolve = async () => {
    if (!(await appConfirm('确定解散该群聊吗？解散后群聊和聊天记录将被删除，且不可恢复。'))) return;
    try {
      await api.dissolveGroup(id);
      navigate('/messages');
    } catch (e) { alert(e.message); }
  };

  const openMembers = async () => {
    setMemberError('');
    setShowMembers(true);
    if (isOwner) {
      try { setJoinRequests(await api.getGroupJoinRequests(id)); }
      catch { setJoinRequests([]); }
    }
  };

  const toggleJoinApproval = async () => {
    setMemberBusy(true);
    setMemberError('');
    try {
      await api.updateGroupSettings(id, { joinApproval: !group?.join_approval });
      await groupQuery.reload();
    } catch (e) { setMemberError(e.message); }
    finally { setMemberBusy(false); }
  };

  const changeAvatar = async (file) => {
    if (!file) return;
    setAvatarBusy(true);
    setMemberError('');
    try {
      const up = await api.uploadMedia([file]);
      const item = up.files?.[0];
      if (!item) throw new Error('上传失败');
      await api.updateGroupAvatar(id, item.url);
      await groupQuery.reload();
    } catch (e) { setMemberError(e.message); }
    finally { setAvatarBusy(false); }
  };

  const removeAvatar = async () => {
    setAvatarBusy(true);
    setMemberError('');
    try {
      await api.updateGroupAvatar(id, '');
      await groupQuery.reload();
    } catch (e) { setMemberError(e.message); }
    finally { setAvatarBusy(false); }
  };

  const handleJoinRequest = async (uid, action) => {
    setMemberBusy(true);
    setMemberError('');
    try {
      await api.handleGroupJoinRequest(id, uid, action);
      setJoinRequests((prev) => prev.filter((r) => r.uid !== uid));
      await groupQuery.reload();
    } catch (e) { setMemberError(e.message); }
    finally { setMemberBusy(false); }
  };

  const joinGroup = async () => {
    setJoinBusy(true);
    setJoinMsg('');
    try {
      const r = await api.joinGroup(id);
      if (r.pending) {
        setJoinMsg('已提交加入申请，请等待群主审核');
      } else {
        messagesQuery.reload();
      }
      await groupQuery.reload();
    } catch (e) { setJoinMsg(e.message); }
    finally { setJoinBusy(false); }
  };

  if (loading) return <div className="page group-chat-page"><div className="container group-chat-container chat-layout-container"><div className="loading">加载中...</div></div></div>;

  if (group && !isMember) {
    const pendingJoin = joinStatus === 'pending';
    return (
      <div className="page group-chat-page">
        <div className="container group-chat-container chat-layout-container">
          <div className="chat-fixed-top">
        <div className="chat-top-links">
            <button className="back-btn" onClick={() => navigate('/messages')}>← 私信中心</button>
          </div>
          <div className="chat-header">
            <div className="avatar">
              {group.avatar ? <img src={group.avatar} alt="" /> : <AppIcon name="Users" size={22}/>}
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>{group.name}</div>
              <div className="post-time">UID {group.uid} · 群聊</div>
            </div>
          </div>
          </div>
          <div className="group-join-card">
            <div className="group-join-icon"><AppIcon name="Users" size={28}/></div>
            <div className="group-join-title">{group.name}</div>
            <p className="muted">
              {group.join_approval
                ? '该群已开启入群验证，加入申请需要群主审核。'
                : '加入后即可查看群消息并参与聊天。'}
            </p>
            {joinMsg && <div className="form-error">{joinMsg}</div>}
            {pendingJoin ? (
              <button className="btn btn-secondary" type="button" disabled>已申请，等待群主审核</button>
            ) : (
              <button className="btn btn-primary" type="button" disabled={joinBusy} onClick={joinGroup}>
                {joinBusy ? '处理中...' : (joinStatus === 'rejected' ? '重新申请加入' : (group.join_approval ? '申请加入' : '加入群聊'))}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page group-chat-page">
      <div className="container group-chat-container chat-layout-container">
        <div className="chat-fixed-top">
        <div className="chat-top-links">
          <button className="back-btn" onClick={() => navigate('/messages')}>← 私信中心</button>
          {coins != null && <span className="coin-badge"><AppIcon name="Coins" size={13}/> {coins} 鹏币</span>}
        </div>
        <div className="chat-header">
          <div className="avatar">
            {group?.avatar ? <img src={group.avatar} alt="" /> : (group?.is_all ? <AppIcon name="School" size={22}/> : <AppIcon name="Users" size={22}/>)}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600 }}>{group?.name}</div>
            <div className="post-time">{members.length} 位成员 · 群聊{group?.uid ? ` · UID ${group.uid}` : ''}</div>
          </div>
          {group?.is_all ? <span className="anon-badge">全体成员</span> : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button className="reply-link" onClick={openMembers}>
                成员
              </button>
              {isOwner ? (
                <button className="reply-link" style={{ color: 'var(--danger)' }} onClick={dissolve}>解散</button>
              ) : (
                <button className="reply-link" style={{ color: 'var(--danger)' }} onClick={leave}>退出</button>
              )}
            </div>
          )}
        </div>

        {(error || groupQuery.error?.message || messagesQuery.error?.message || pollError) && (
          <div className="form-error" role="alert">
            {error || groupQuery.error?.message || messagesQuery.error?.message || pollError}
            <button type="button" className="link-btn" onClick={() => { setPollError(''); groupQuery.reload(); messagesQuery.reload(); }}>重新加载</button>
          </div>
        )}
        {!messages.some((m) => m.share_type) && members.length > 0 && (
          <div className="group-members-hint">成员：{members.slice(0, 8).map((m) => m.nickname || m.uid).join('、')}{members.length > 8 ? ' 等' : ''}</div>
        )}

        </div>
        <div ref={chatBoxRef} className="chat-box" role="log" aria-live="polite" aria-label="群聊消息记录">
          {messages.length === 0 ? <div className="search-hint">还没有消息，快来聊第一句吧～</div> : messages.map((m) => {
            const mine = m.from_uid === user.uid;
            return (
              <div key={m.id} className={`chat-row group-row ${mine ? 'mine' : ''}`}>
                {!mine && (
                  <span className="post-avatar chat-avatar">
                    {m.avatar ? <img src={m.avatar} alt="" /> : (m.nickname || '?')[0]}
                  </span>
                )}
                <div className="chat-bubble-wrap">
                  <div className="chat-sender" style={{ fontSize: 12, lineHeight: 1.35, color: "var(--muted)", marginBottom: 4, padding: "0 4px" }}>{m.custom_tag && <span className="user-custom-tag" style={{ color: m.tag_color || 'var(--primary)' }}>{m.custom_tag}</span>} {m.nickname || (mine ? (user.nickname || '我') : m.from_uid)}</div>
                  <div
                    className="chat-bubble"
                    onDoubleClick={() => { if (!m.recalled) setActionMsg(m); }}
                    onContextMenu={(e) => { e.preventDefault(); if (!m.recalled) setActionMsg(m); }}
                  >
                    {m.recalled ? (
                      <div className="recalled-text">{mine ? '你' : (m.nickname || '成员')}撤回了一条消息</div>
                    ) : (
                      <>
                        {m.quote_id && (
                          <div className="chat-quote-block">
                            <strong>@{m.quote_from_nickname || m.quote_from_uid}</strong>
                            <span>{quoteText(m)}</span>
                          </div>
                        )}
                        {m.body_pruned_at && !m.content && !(m.media && m.media.length) && !m.share && (
                          <div className="chat-restore-hint">此条历史消息在当前设备没有副本，请使用曾保存过它的设备打开该群聊以恢复。</div>
                        )}
                        {m.content && m.share_type !== 'redpacket' && <div>{m.content}</div>}
                        {m.media && m.media.length > 0 && <MediaView media={m.media} small />}
                        {m.share?.type === 'post' && (
                      <button type="button" className="share-card" onClick={() => navigate(`/post/${m.share.id}`)}>
                        <span className="share-card-icon"><AppIcon name="Paperclip" size={18}/></span>
                        <span>{m.share.post?.content?.slice(0, 40) || '分享的帖子'}</span>
                        <span className="share-card-go">查看 →</span>
                      </button>
                    )}
                    {m.share?.type === 'profile' && (
                      <button type="button" className="share-card" onClick={() => navigate(`/profile/${m.share.id}`)}>
                        <span className="share-card-icon"><AppIcon name="UserRound" size={18}/></span>
                        <span>{m.share.user?.nickname || '分享的个人主页'}</span>
                        <span className="share-card-go">查看 →</span>
                      </button>
                    )}
                    {m.share?.type === 'redpacket' && m.share.packet && (
                      <div className="redpacket-card">
                        <div className="redpacket-icon"><AppIcon name="Gift" size={28}/></div>
                        <div className="redpacket-note">{m.share.packet.note}</div>
                        <div className="redpacket-meta">
                          {m.share.packet.remaining_count > 0
                            ? `剩余 ${m.share.packet.remaining} 鹏币 / ${m.share.packet.count} 个`
                            : `已抢完（${m.share.packet.count} 个红包）`}
                        </div>
                        {m.share.packet.my_amount != null ? (
                          <div className="redpacket-claimed">已领取 {m.share.packet.my_amount} 鹏币</div>
                        ) : m.share.packet.remaining_count > 0 ? (
                          <button className="btn btn-primary redpacket-btn" onClick={() => claim(m.share.packet.id)}>开红包</button>
                        ) : (
                          <div className="redpacket-claimed">红包已抢光</div>
                        )}
                      </div>
                    )}
                      </>
                    )}
                  </div>
                  <div className="chat-time">{m.created_at}</div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="chat-composer-area">
        {pending.length > 0 && (
          <div className="composer-media">
            {pending.map((m, i) => (
              <div key={i} className="composer-media-item">
                {m.type === 'image' && <img src={m.url} alt="" />}
                {m.type === 'video' && <video src={m.url} muted />}
                {m.type === 'audio' && <span><AppIcon name="Mic" size={14}/> 语音</span>}
                {m.type === 'sticker' && <img src={m.url} alt="表情包" className="pending-sticker" />}
                {m.type === 'file' && <span><AppIcon name="Paperclip" size={14}/> {m.name || '文件'}</span>}
                <button type="button" onClick={() => setPending(pending.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
          </div>
        )}

        {quoteMsg && (
          <div className="chat-quote-bar">
            <span>引用 {quoteMsg.from_uid === user.uid ? '我' : (quoteMsg.nickname || quoteMsg.from_uid)}：{quoteMsg.content || '[多媒体]'}</span>
            <button type="button" onClick={() => setQuoteMsg(null)}>×</button>
          </div>
        )}

        <form className="chat-form chat-form-rich" onSubmit={send}>
          <input className="form-input" placeholder={`发消息到「${group?.name}」...`} value={input} onChange={(e) => setInput(e.target.value)} />
          <button type="button" className="media-btn" onClick={() => setShowPacket(true)} title="发红包"><AppIcon name="Gift" size={19}/></button>
          <button type="button" className="media-btn" onClick={() => setShowSticker(!showSticker)} title="表情包"><AppIcon name="Sticker" size={19}/></button>
          <label className="media-btn" title="图片 / 视频 / 语音">
            <AppIcon name="Image" size={19}/>
            <input type="file" accept="image/*,video/*,audio/*" multiple hidden onChange={(e) => { uploadFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <label className="media-btn" title="发送文件">
            <AppIcon name="Paperclip" size={19}/>
            <input type="file" hidden onChange={(e) => { uploadFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <RecordButton onRecorded={sendVoice} disabled={uploading || sending} />
          <button className="btn btn-primary" type="submit" disabled={uploading || sending || (!input.trim() && pending.length === 0)}>
            {sending ? '发送中...' : uploading ? '上传中...' : '发送'}
          </button>
        </form>
        </div>
        <p className="chat-legal">
          聊天请遵守社区公约，禁止骚扰、诈骗、侵权或泄露隐私 ·
          <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>用户协议</button>
        </p>

        {showSticker && (
          <StickerPicker
            onClose={() => setShowSticker(false)}
            onPick={(url) => { setPending((prev) => [...prev, { type: 'sticker', url }]); setShowSticker(false); }}
          />
        )}
      </div>

      {showPacket && (
        <Portal><div className="modal-overlay" onClick={() => setShowPacket(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title"><AppIcon name="Gift" size={17}/> 发群红包</div>
            <div className="modal-sub">红包金额外另收 1% 税费（最低 1 鹏币），由发送者承担</div>
            {error && <div className="form-error">{error}</div>}
            <form onSubmit={sendPacket}>
              <div className="form-group">
                <label className="form-label">总鹏币（当前余额 {coins ?? 0}）</label>
                <input className="form-input" type="number" min="1" value={packetTotal} onChange={(e) => setPacketTotal(e.target.value)} placeholder="例如 100" />
              </div>
              <div className="form-group">
                <div className="settings-row-desc">红包：{Number(packetTotal) > 0 ? Number(packetTotal) : 0} 鹏币 · 税费：{Number(packetTotal) > 0 ? Math.max(1, Math.ceil(Number(packetTotal) * 0.01)) : 0} 鹏币 · 合计：{Number(packetTotal) > 0 ? Number(packetTotal) + Math.max(1, Math.ceil(Number(packetTotal) * 0.01)) : 0} 鹏币</div>
              </div>
              <div className="form-group">
                <label className="form-label">红包个数</label>
                <input className="form-input" type="number" min="1" value={packetCount} onChange={(e) => setPacketCount(e.target.value)} placeholder="例如 5" />
              </div>
              <div className="form-group">
                <label className="form-label">祝福语</label>
                <input className="form-input" value={packetNote} onChange={(e) => setPacketNote(e.target.value)} maxLength={60} />
              </div>
              <div className="form-group">
                <label className="form-label">支付密码</label>
                <input className="form-input" type="password" inputMode="numeric" maxLength={6} value={packetPwd} onChange={(e) => setPacketPwd(e.target.value.replace(/\D/g, ''))} placeholder="6 位数字，可在钱包设置" />
              </div>
              <p className="legal-notice" style={{ textAlign: 'left' }}>
                鹏币不可提现；红包发出后由群成员抢取，纠纷由双方协商。发送即同意
                <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议与免责声明》</button>
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowPacket(false)}>取消</button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>塞进红包</button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}

      {showMembers && (
        <Portal><div className="modal-overlay" onClick={() => setShowMembers(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title"><AppIcon name="Users" size={17}/> 群成员（{members.length}）</div>
            {isOwner && (
              <div className="group-avatar-edit">
                <span className="avatar" style={{ width: 48, height: 48, fontSize: 18 }}>
                  {group?.avatar ? <img src={group.avatar} alt="" /> : <AppIcon name="Users" size={22}/>}
                </span>
                <label className="btn btn-secondary" style={{ cursor: 'pointer', padding: '7px 12px', fontSize: 12 }}>
                  {avatarBusy ? '上传中...' : '更换群头像'}
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    disabled={avatarBusy}
                    onChange={(e) => { changeAvatar(e.target.files[0]); e.target.value = ''; }}
                  />
                </label>
                {group?.avatar && (
                  <button type="button" className="reply-link" disabled={avatarBusy} onClick={removeAvatar}>移除</button>
                )}
              </div>
            )}
            {memberError && <div className="form-error">{memberError}</div>}
            {isOwner && (
              <label className="group-setting-row">
                <span>
                  <strong>入群验证</strong>
                  <span className="muted">开启后，其他人加入该群需要你同意</span>
                </span>
                <input
                  type="checkbox"
                  checked={!!group?.join_approval}
                  disabled={memberBusy}
                  onChange={toggleJoinApproval}
                />
              </label>
            )}
            {isOwner && joinRequests.length > 0 && (
              <div className="join-request-list">
                <div className="search-header"><span>待审核加入申请 · {joinRequests.length}</span></div>
                {joinRequests.map((r) => (
                  <div key={r.uid} className="join-request-row">
                    <span className="post-avatar chat-avatar">
                      {r.avatar ? <img src={r.avatar} alt="" /> : (r.nickname || r.uid || '?')[0]}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{r.nickname || r.uid}</div>
                      <div className="post-time">UID {r.uid}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '5px 10px', fontSize: 12 }}
                      disabled={memberBusy}
                      onClick={() => handleJoinRequest(r.uid, 'approve')}
                    >
                      同意
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '5px 10px', fontSize: 12 }}
                      disabled={memberBusy}
                      onClick={() => handleJoinRequest(r.uid, 'reject')}
                    >
                      拒绝
                    </button>
                  </div>
                ))}
              </div>
            )}
            {isOwner && (
              <form onSubmit={invite} style={{ marginBottom: 8 }}>
                <div className="form-group">
                  <label className="form-label">邀请新成员（多个 UID 用空格或逗号分隔）</label>
                  <input
                    className="form-input"
                    value={inviteInput}
                    onChange={(e) => setInviteInput(e.target.value)}
                    placeholder="输入用户 UID"
                  />
                </div>
                <button className="btn btn-primary" type="submit" disabled={memberBusy} style={{ width: '100%' }}>
                  {memberBusy ? '处理中...' : '邀请加入'}
                </button>
              </form>
            )}
            <div style={{ maxHeight: 280, overflowY: 'auto', margin: '8px 0' }}>
              {members.map((m) => (
                <div key={m.uid} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                  <span className="post-avatar chat-avatar">
                    {m.avatar ? <img src={m.avatar} alt="" /> : (m.nickname || m.uid || '?')[0]}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{m.nickname || m.uid}</div>
                    <div className="post-time">{m.uid}{m.role === 'owner' ? ' · 群主' : ''}</div>
                  </div>
                  {isOwner && m.role !== 'owner' && (
                    <button
                      type="button"
                      className="reply-link"
                      style={{ color: 'var(--danger)' }}
                      disabled={memberBusy}
                      onClick={() => kick(m.uid)}
                    >
                      移出
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {isOwner ? (
                <button type="button" className="btn btn-secondary" style={{ flex: 1, color: 'var(--danger)' }} onClick={dissolve}>解散群聊</button>
              ) : (
                <button type="button" className="btn btn-secondary" style={{ flex: 1, color: 'var(--danger)' }} onClick={leave}>退出群聊</button>
              )}
              <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowMembers(false)}>关闭</button>
            </div>
          </div>
        </div></Portal>
      )}

      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />

      {actionMsg && (
        <Portal>
          <div className="modal-overlay" onClick={() => setActionMsg(null)}>
            <div className="action-sheet" onClick={(e) => e.stopPropagation()}>
              {actionMsg.from_uid === user.uid && <button type="button" onClick={recall}>撤回</button>}
              <button type="button" onClick={() => { setQuoteMsg(actionMsg); setActionMsg(null); }}>引用</button>
              <button type="button" className="cancel" onClick={() => setActionMsg(null)}>取消</button>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
}
