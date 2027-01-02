import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { AppIcon } from '../components/IconPicker.jsx';
import MediaView from '../components/MediaView.jsx';
import StickerPicker from '../components/StickerPicker.jsx';
import RecordButton from '../components/RecordButton.jsx';
import Portal from '../components/Portal.jsx';
import AgreementModal from '../components/AgreementModal.jsx';
import { makeQueryKey, useCachedQuery, getCachedQueryData } from '../queryCache.js';
import { loadChatMessages, saveChatMessages, mergeChatMessages, migrateLegacyChatCache } from '../chatHistory.js';

export default function Messages() {
  const { uid } = useParams();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [input, setInput] = useState('');
  const [pending, setPending] = useState([]);
  const [showSticker, setShowSticker] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [reason, setReason] = useState('');
  const [reportMedia, setReportMedia] = useState([]);
  const [reportUploading, setReportUploading] = useState(false);
  const [actionMsg, setActionMsg] = useState(null);
  const [quoteMsg, setQuoteMsg] = useState(null);
  const [showAgreement, setShowAgreement] = useState(false);
  const chatBoxRef = useRef(null);

  // 私信内容本地缓存：再次进入直接显示上次消息，后台静默补拉
  const peerQuery = useCachedQuery(
    makeQueryKey('user', { uid }),
    () => api.getUser(uid),
    { enabled: !!user }
  );
  const conversationQuery = useCachedQuery(
    makeQueryKey('conversation', { uid }),
    () => api.getConversation(uid),
    { enabled: !!user, persist: false }
  );
  const legacyCachedMessagesRef = useRef(getCachedQueryData(makeQueryKey('conversation', { uid })));
  const peer = peerQuery.data || null;
  const messages = conversationQuery.data || [];
  const cachedMessagesRef = useRef(Array.isArray(conversationQuery.data) ? conversationQuery.data : []);
  const lastSyncedMessageIdRef = useRef(0);
  cachedMessagesRef.current = Array.isArray(conversationQuery.data) ? conversationQuery.data : [];
  const loading = authLoading || peerQuery.loading || conversationQuery.loading;

  useEffect(() => {
    if (authLoading) return;
    if (!user) { navigate('/login'); return; }
  }, [user, authLoading, navigate]);

  useEffect(() => { setBlocked(!!peer?.blocked_by_me); }, [peer]);

  const loadMessages = async () => {
    await migrateLegacyChatCache(user?.uid).catch(() => {});
    const indexedLocal = await loadChatMessages(user?.uid, 'dm', uid);
    // 迁移旧版本 useCachedQuery(localStorage) 中仍存在的消息，防止升级后只读空的 IndexedDB。
    const legacyCached = Array.isArray(legacyCachedMessagesRef.current) ? legacyCachedMessagesRef.current : cachedMessagesRef.current;
    const local = mergeChatMessages(indexedLocal, legacyCached);
    if (local.length) await saveChatMessages(user?.uid, 'dm', uid, local);
    const localMaxId = local.reduce((max, message) => Math.max(max, Number(message.id) || 0), 0);
    const afterId = Math.max(lastSyncedMessageIdRef.current, localMaxId);
    let remote = await api.getConversation(uid, afterId);
    const localById = new Map(local.map((m) => [String(m.id), m]));
    const recoverable = remote.filter((m) => {
      const cached = localById.get(String(m.id));
      return m.body_pruned_at && !m.recalled && cached &&
        ((cached.content || '') || (Array.isArray(cached.media) && cached.media.length) || cached.share_type);
    });
    if (recoverable.length) {
      const restored = await api.restoreMessages(uid, recoverable.map((m) => {
        const cached = localById.get(String(m.id));
        return { id: m.id, content: cached.content || '', media: cached.media || [],
          share_type: cached.share_type || null, share_id: cached.share_id || null };
      })).catch(() => ({ restored: 0 }));
      if (restored?.restored > 0) remote = await api.getConversation(uid);
    }
    const merged = mergeChatMessages(remote, local);
    const saved = await saveChatMessages(user?.uid, 'dm', uid, merged);
    if (saved) {
      const ids = remote.filter((m) => !m.body_pruned_at).map((m) => m.id);
      if (ids.length) api.ackMessageStorage(uid, ids).catch(() => {});
    }
    lastSyncedMessageIdRef.current = merged.reduce((max, message) => Math.max(max, Number(message.id) || 0), afterId);
    conversationQuery.updateData(merged);
    return merged;
  };

  useEffect(() => {
    if (!user) return undefined;
    loadMessages().catch(() => {});
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try { await loadMessages(); } catch { /* 弱网下保留 IndexedDB 历史 */ }
    }, 15000);
    return () => clearInterval(timer);
  }, [uid, user?.uid]);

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
    e.preventDefault();
    if (sending) return;
    if (!input.trim() && pending.length === 0) return;
    setSending(true);
    try {
      await api.sendMessage(uid, input.trim(), pending, null, quoteMsg ? quoteMsg.id : null);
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
      await api.recallMessage(actionMsg.id);
      setActionMsg(null);
      await loadMessages();
    } catch (e) { alert(e.message); }
  };

  const quoteText = (m) => {
    if (m.quote_recalled) return '消息已撤回';
    return m.quote_content || '[图片/表情]';
  };

  // 语音：第二次点击结束录音后直接上传并发送
  const sendVoice = async (file) => {
    if (!file || sending) return;
    setSending(true);
    setUploading(true);
    try {
      const up = await api.uploadMedia([file]);
      if (!up.files || up.files.length === 0) return;
      await api.sendMessage(uid, '', up.files);
      await loadMessages();
    } catch (err) { alert(err.message); }
    finally { setSending(false); setUploading(false); }
  };

  const renderShare = (m) => {
    if (!m.share_type) return null;
    if (m.share_type === 'post') {
      return (
        <button type="button" className="share-card" onClick={() => navigate(`/post/${m.share_id}`)}>
          <span className="share-card-icon"><AppIcon name="Paperclip" size={18}/></span>
          <span>分享的帖子</span>
          <span className="share-card-go">查看 →</span>
        </button>
      );
    }
    if (m.share_type === 'profile') {
      return (
        <button type="button" className="share-card" onClick={() => navigate(`/profile/${m.share_id}`)}>
          <span className="share-card-icon"><AppIcon name="UserRound" size={18}/></span>
          <span>分享的个人主页</span>
          <span className="share-card-go">查看 →</span>
        </button>
      );
    }
    return null;
  };

  const toggleBlock = async () => {
    try {
      const r = await api.blockUser(uid);
      setBlocked(r.blocked);
      alert(r.blocked ? '已拉黑该用户，双方将无法发送私信' : '已取消拉黑');
    } catch (e) { alert(e.message); }
  };

  const uploadReportImages = async (files) => {
    const selected = Array.from(files || []).filter((file) => file.type.startsWith('image/'));
    if (!selected.length) return;
    if (reportMedia.length + selected.length > 6) { alert('最多上传 6 张举报图片'); return; }
    setReportUploading(true);
    try {
      const up = await api.uploadMedia(selected);
      setReportMedia((prev) => [...prev, ...(up.files || []).filter((item) => item.type === 'image')].slice(0, 6));
    } catch (err) { alert(err.message); }
    finally { setReportUploading(false); }
  };

  const submitReport = async (e) => {
    e.preventDefault();
    if (!reason.trim()) return;
    try {
      await api.reportUser(uid, reason.trim(), reportMedia);
      setShowReport(false);
      setReason('');
      setReportMedia([]);
      alert('举报已提交，处理结果与理由会在通知中告知你');
    } catch (err) { alert(err.message); }
  };

  if (!user) return null;

  return (
    <div className="page direct-chat-page">
      <div className="container direct-chat-container">
        <div className="chat-fixed-top">
        <div className="chat-top-links">
          <button className="back-btn" onClick={() => { if (window.history.length > 1) navigate(-1); else navigate('/messages'); }}>← 返回</button>
          <button className="btn-text" onClick={() => navigate('/messages')}><AppIcon name="MessageCircle" size={15}/> 私信中心</button>
        </div>
        <div className="chat-header">
          <button type="button" className="chat-header-user" onClick={() => navigate(`/profile/${peer?.uid || uid}`)} title="查看 TA 的主页">
            <span className="avatar">{peer?.avatar ? <img src={peer.avatar} alt="" /> : (peer?.nickname || '?')[0]}</span>
            <span className="chat-header-user-info">
              <span style={{ fontWeight: 600 }}>{peer?.nickname || uid}</span>
              <span className="post-time">与 TA 的私信 · 点击查看主页</span>
            </span>
          </button>
          <button className="reply-link" onClick={() => setShowReport(true)}><AppIcon name="Flag" size={15}/> 举报</button>
          <button className="reply-link" onClick={toggleBlock} style={{ color: 'var(--danger)' }}>
            {blocked ? '取消拉黑' : '拉黑'}
          </button>
        </div>
        </div>
        <div ref={chatBoxRef} className="chat-box" role="log" aria-live="polite" aria-label="私信消息记录">
          {loading ? <div className="loading">加载中...</div> :
            messages.length === 0 ? <div className="search-hint">还没有消息，说点什么吧～</div> :
            messages.map((m) => (
              <div key={m.id} className={`chat-row ${m.from_uid === user.uid ? 'mine' : ''}`}>
                {m.from_uid !== user.uid && (
                  <span className="post-avatar chat-avatar">
                    {peer?.avatar ? <img src={peer.avatar} alt="" /> : (peer?.nickname || uid || '?')[0]}
                  </span>
                )}
                <div className="chat-bubble-wrap">
                  <div className="chat-sender" style={{ fontSize: 12, lineHeight: 1.35, color: "var(--muted)", marginBottom: 4, padding: "0 4px" }}>{m.from_uid === user.uid ? (user.nickname || '我') : (peer?.nickname || uid)}</div>
                  <div
                  className="chat-bubble"
                  onDoubleClick={() => { if (!m.recalled) setActionMsg(m); }}
                  onContextMenu={(e) => { e.preventDefault(); if (!m.recalled) setActionMsg(m); }}
                >
                  {m.recalled ? (
                    <div className="recalled-text">{m.from_uid === user.uid ? '你' : '对方'}撤回了一条消息</div>
                  ) : (
                    <>
                      {m.quote_id && (
                        <div className="chat-quote-block">
                          <strong>@{m.quote_from_nickname || m.quote_from_uid}</strong>
                          <span>{quoteText(m)}</span>
                        </div>
                      )}
                      {m.body_pruned_at && !m.content && !(m.media && m.media.length) && !m.share && (
                        <div className="chat-restore-hint">此条历史消息在当前设备没有副本，请使用曾保存过它的设备打开该会话以恢复。</div>
                      )}
                      {m.content && <div>{m.content}</div>}
                      {m.media && m.media.length > 0 && <MediaView media={m.media} small />}
                      {renderShare(m)}
                    </>
                  )}
                  </div>
                  <div className="chat-time">
                    {m.created_at}
                    {m.from_uid === user.uid && <span style={{ marginLeft: 6, color: m.read ? 'var(--primary)' : 'var(--text-light)' }}>{m.read ? '已读' : '未读'}</span>}
                  </div>
                </div>
              </div>
            ))
          }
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
            <span>引用 {quoteMsg.from_uid === user.uid ? '我' : (peer?.nickname || quoteMsg.from_uid)}：{quoteMsg.content || '[多媒体]'}</span>
            <button type="button" onClick={() => setQuoteMsg(null)}>×</button>
          </div>
        )}

        <form className="chat-form chat-form-rich" onSubmit={send}>
          <input
            className="form-input"
            placeholder={blocked ? '你已拉黑对方，无法发送私信' : '输入消息...'}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={blocked}
          />
          <button type="button" className="media-btn" onClick={() => setShowSticker(!showSticker)} title="表情包" disabled={blocked}><AppIcon name="Sticker" size={19}/></button>
          <label className="media-btn" title="图片 / 视频 / 语音">
            <AppIcon name="Image" size={19}/>
            <input type="file" accept="image/*,video/*,audio/*" multiple hidden disabled={blocked}
              onChange={(e) => { uploadFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <label className="media-btn" title="发送文件">
            <AppIcon name="Paperclip" size={19}/>
            <input type="file" hidden disabled={blocked}
              onChange={(e) => { uploadFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <RecordButton onRecorded={sendVoice} disabled={blocked || uploading || sending} />
          <button className="btn btn-primary" type="submit" disabled={blocked || uploading || sending || (!input.trim() && pending.length === 0)}>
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

      {showReport && (
        <Portal><div className="modal-overlay" onClick={() => setShowReport(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <h3><AppIcon name="Flag" size={17}/> 举报用户</h3>
            <p className="anon-hint">举报对象：{peer?.nickname || uid}</p>
            <form onSubmit={submitReport}>
              <textarea
                className="form-input"
                rows={4}
                placeholder="请描述举报原因（如骚扰、诈骗、违规内容等）"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                autoFocus
              />
              <div className="report-evidence-tools">
                <label className="btn btn-secondary report-image-picker">
                  <AppIcon name="ImagePlus" size={16}/> {reportUploading ? '图片上传中…' : '添加图片证据'}
                  <input type="file" accept="image/*" multiple hidden disabled={reportUploading || reportMedia.length >= 6}
                    onChange={(e) => { uploadReportImages(e.target.files); e.target.value = ''; }} />
                </label>
                <span className="post-time">{reportMedia.length}/6 张</span>
              </div>
              {reportMedia.length > 0 && <div className="report-evidence-grid">{reportMedia.map((item, index) => (
                <div className="report-evidence-item" key={item.url || index}>
                  <img src={item.url} alt="举报证据"/>
                  <button type="button" onClick={() => setReportMedia((prev) => prev.filter((_, i) => i !== index))} aria-label="移除图片">×</button>
                </div>
              ))}</div>}
              <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowReport(false)}>取消</button>
                <button type="submit" className="btn btn-primary" disabled={!reason.trim() || reportUploading}>提交举报</button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
