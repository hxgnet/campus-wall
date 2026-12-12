import { useState, useRef, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, EMOJIS } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import CameraCapture from '../components/CameraCapture.jsx';
import RecordButton from '../components/RecordButton.jsx';
import AgreementModal from '../components/AgreementModal.jsx';

function kindOf(mime) {
  if (/^image\//.test(mime)) return 'image';
  if (/^video\//.test(mime)) return 'video';
  if (/^audio\//.test(mime)) return 'audio';
  return null;
}

// 部分 WebView 用系统相机拍照后拿不到 MIME 类型，这里按扩展名兜底识别
function kindOfFile(file) {
  const known = kindOf(file.type || '');
  if (known) return known;
  const name = (file.name || '').toLowerCase();
  if (/\.(mp4|mov|m4v|3gp|webm|mkv)$/.test(name)) return 'video';
  if (/\.(m4a|mp3|aac|wav|ogg|amr)$/.test(name)) return 'audio';
  if (/\.(jpe?g|png|gif|webp|heic|heif|bmp)$/.test(name)) return 'image';
  return 'image';
}

// 系统相机在 WebView 中可能既没有 MIME 也没有扩展名，直接读文件头识别
function sniffMime(buf) {
  const ascii = (start, len) => String.fromCharCode(...buf.slice(start, start + len));
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && ascii(1, 3) === 'PNG') return 'image/png';
  if (ascii(0, 3) === 'GIF') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (ascii(0, 4) === '\x1aE\xdf\xa3') return 'video/webm';
  if (ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4);
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heim', 'heis'].includes(brand)) return 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    if (['3gp4', '3gp5', '3g2a'].includes(brand)) return 'video/3gpp';
    return 'video/mp4';
  }
  return '';
}

const EXT_BY_MIME = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/heif': 'heif', 'video/mp4': 'mp4', 'video/quicktime': 'mov',
  'video/webm': 'webm', 'video/3gpp': '3gp', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3',
};

// 统一补齐 MIME 与扩展名，避免服务端把相机文件识别成普通文件（无法预览）
async function normalizeMediaFile(file) {
  let mime = (file && file.type) || '';
  if (!kindOf(mime)) {
    try {
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      mime = sniffMime(head);
    } catch { mime = ''; }
  }
  if (!kindOf(mime)) {
    const kind = kindOfFile(file);
    mime = kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mp4' : 'image/jpeg';
  }
  let name = (file && file.name) || `upload-${Date.now()}`;
  if (!/\.[a-z0-9]{2,5}$/i.test(name)) {
    const ext = EXT_BY_MIME[mime] || (mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '');
    name += `.${ext}`;
  }
  try {
    return new File([file], name, { type: mime });
  } catch {
    return file;
  }
}

export default function CreatePost() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const [content, setContent] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [displayMode, setDisplayMode] = useState('standard');
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState([]);
  const [media, setMedia] = useState([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [mentionList, setMentionList] = useState([]);
  const [mentionPos, setMentionPos] = useState(null);
  const [quote, setQuote] = useState(null);
  const textareaRef = useRef(null);

  // 从帖子卡片「引用」进入时，加载原帖信息
  useEffect(() => {
    const qid = searchParams.get('quote');
    if (qid) {
      api.getPost(qid).then((d) => {
        const p = d.post || d;
        setQuote({ id: Number(qid), content: p.content, nickname: p.nickname, category: p.category });
      }).catch(() => {});
    }
  }, [searchParams]);

  if (!user) {
    return (
      <div className="page">
        <div className="container" style={{ textAlign: 'center', marginTop: 80 }}>
          <div className="empty-icon" style={{ fontSize: 48 }}>🔐</div>
          <p style={{ margin: '12px 0' }}>请先登录后再发帖</p>
          <button className="btn btn-primary" onClick={() => navigate('/login')}>去登录</button>
        </div>
      </div>
    );
  }

  const handleFiles = async (e) => {
    const files = Array.from(e.target.files);
    e.target.value = '';
    for (const raw of files) {
      const file = await normalizeMediaFile(raw);
      const type = kindOf(file.type) || 'file';
      const reader = new FileReader();
      reader.onload = () => setMedia((prev) => [...prev, { url: reader.result, file, type }]);
      reader.onerror = () => alert(`读取文件失败：${file.name || '未知文件'}`);
      reader.readAsDataURL(file);
    }
  };

  // 摄像头拍摄结果：立即上传，拿到服务端地址后加入媒体列表
  const handleCapture = async ({ type, photoBlob, videoBlob, file }) => {
    setUploading(true);
    try {
      const upload = async (blob, name, mime) => {
        const res = await api.uploadMedia([new File([blob], name, { type: mime })]);
        return res.files[0];
      };
      const stamp = Date.now();
      if (file) {
        const normalized = await normalizeMediaFile(file);
        const res = await api.uploadMedia([normalized]);
        if (!res.files || !res.files.length) throw new Error('服务器没有收到文件，请重试');
        setMedia((prev) => [...prev, { ...res.files[0], serverOnly: true }]);
      } else if (type === 'image') {
        const saved = await upload(photoBlob, `camera-${stamp}.jpg`, 'image/jpeg');
        setMedia((prev) => [...prev, { type: 'image', url: saved.url, serverOnly: true }]);
      } else if (type === 'video') {
        const ext = (videoBlob.type || '').includes('mp4') ? 'mp4' : 'webm';
        const saved = await upload(videoBlob, `camera-${stamp}.${ext}`, videoBlob.type || 'video/webm');
        setMedia((prev) => [...prev, { type: 'video', url: saved.url, serverOnly: true }]);
      } else {
        const ext = (videoBlob.type || '').includes('mp4') ? 'mp4' : 'webm';
        const photo = await upload(photoBlob, `live-${stamp}.jpg`, 'image/jpeg');
        const clip = await upload(videoBlob, `live-${stamp}.${ext}`, videoBlob.type || 'video/webm');
        setMedia((prev) => [...prev, { type: 'live', url: photo.url, video: clip.url, serverOnly: true }]);
      }
    } catch (err) {
      alert(`上传失败：${err.message}`);
    } finally {
      setUploading(false);
    }
  };

  const addTag = () => {
    const t = tagInput.trim().replace(/^#/, '');
    if (t && !tags.includes(t) && tags.length < 5) {
      setTags([...tags, t]);
      setTagInput('');
    }
  };

  const handleContentChange = (e) => {
    const val = e.target.value;
    setContent(val);
    const cursor = e.target.selectionStart;
    const before = val.slice(0, cursor);
    const match = before.match(/@([a-zA-Z0-9_\u4e00-\u9fa5]{0,20})$/);
    if (match) {
      const q = match[1];
      if (q.length > 0) {
        api.searchUsers(q).then(setMentionList).catch(() => {});
        const ta = textareaRef.current;
        if (ta) {
          const rect = ta.getBoundingClientRect();
          setMentionPos({ top: rect.top - 120, left: rect.left });
        }
      } else {
        setMentionList([]);
      }
    } else {
      setMentionList([]);
    }
  };

  const insertMention = (username) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const cursor = ta.selectionStart;
    const before = content.slice(0, cursor);
    const after = content.slice(cursor);
    const newBefore = before.replace(/@([a-zA-Z0-9_\u4e00-\u9fa5]{0,20})$/, `@${username} `);
    setContent(newBefore + after);
    setMentionList([]);
    setTimeout(() => {
      ta.focus();
      const pos = newBefore.length;
      ta.setSelectionRange(pos, pos);
    }, 0);
  };

  useEffect(() => {
    const close = () => setMentionList([]);
    if (mentionList.length > 0) {
      document.addEventListener('click', close);
      return () => document.removeEventListener('click', close);
    }
  }, [mentionList]);

  const submit = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (!content.trim() && media.length === 0) { alert('请输入内容或添加图片/视频'); return; }
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('content', content);
      fd.append('anonymous', anonymous ? 'true' : 'false');
      fd.append('tags', JSON.stringify(tags));
      fd.append('displayMode', displayMode);
      media.filter((m) => m.file).forEach((m) => fd.append('media', m.file));
      const preUploaded = media.filter((m) => m.serverOnly).map((m) => (
        m.type === 'live' ? { type: 'live', url: m.url, video: m.video } : { type: m.type, url: m.url }
      ));
      if (preUploaded.length) fd.append('mediaUrls', JSON.stringify(preUploaded));
      if (quote) fd.append('quotePostId', String(quote.id));
      const res = await api.createPost(fd);
      alert(res.message || '发布成功');
      navigate('/');
    } catch (err) { alert(err.message); }
    finally { setLoading(false); }
  };

  return (
    <div className="page compose-page">
      <div className="container compose-container">
        <header className="compose-heading"><div><span className="compose-eyebrow">CREATE · CAMPUS WALL</span><h1 className="page-title">发布动态</h1><p>记录校园生活，和同学分享值得记住的瞬间。</p></div><span className="compose-count">{content.length}<small>/3000</small></span></header>
        <form className="compose-form" onSubmit={submit}>
          <div className="compose-panel">
          {quote && (
            <div className="quote-card">
              <div className="quote-head">
                📎 引用 @{quote.nickname || '同学'} · {quote.category || '帖子'}
                <button type="button" className="btn-text" onClick={() => setQuote(null)}>取消引用</button>
              </div>
              <div className="quote-body">{quote.content?.slice(0, 100) || '（无文字内容）'}</div>
            </div>
          )}

          <div className="form-group compose-section" style={{ position: 'relative' }}>
            <label className="form-label">内容</label>
            <textarea
              ref={textareaRef}
              className="form-textarea"
              placeholder="说点什么吧... 输入 @ 可提及其他用户"
              value={content}
              onChange={handleContentChange}
              maxLength={3000}
            />
            {mentionList.length > 0 && mentionPos && (
              <div className="mention-dropdown" style={{ top: mentionPos.top, left: mentionPos.left }} onClick={(e) => e.stopPropagation()}>
                {mentionList.map((u) => (
                  <div key={u.uid} className="mention-item" onClick={() => insertMention(u.username)}>
                    <span className="post-avatar" style={{ width: 24, height: 24, fontSize: 11 }}>
                      {u.avatar ? <img src={u.avatar} alt="" /> : (u.nickname || '?')[0]}
                    </span>
                    <span>@{u.username}</span>
                    <span style={{ color: 'var(--text-light)', fontSize: 12 }}>{u.nickname}</span>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
              <button type="button" className="reply-link" onClick={() => setShowEmoji(!showEmoji)}>😊 表情</button>
              <span style={{ fontSize: 12, color: 'var(--text-light)' }}>{content.length}/3000</span>
            </div>
            {showEmoji && (
              <div className="emoji-picker">
                {EMOJIS.map((e, i) => (<button key={i} type="button" onClick={() => { setContent((c) => c + e); }}>{e}</button>))}
              </div>
            )}
          </div>

          <div className="form-group compose-section">
            <label className="form-label">标签（最多5个，可选）</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="form-input" placeholder="输入标签后回车" value={tagInput} onChange={(e) => setTagInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }} />
              <button type="button" className="btn btn-secondary" onClick={addTag}>添加</button>
            </div>
            {tags.length > 0 && (
              <div style={{ marginTop: 8 }}>
                {tags.map((t, i) => (
                  <span key={i} className="tag-chip" style={{ cursor: 'pointer' }} onClick={() => setTags(tags.filter((_, j) => j !== i))}>#{t} ×</span>
                ))}
              </div>
            )}
          </div>

          <div className="form-group compose-section">
            <label className="form-label">帖子图片展示</label>
            <div className="post-display-mode-picker" role="group" aria-label="帖子图片展示方式">
              <button type="button" className={displayMode === 'standard' ? 'active' : ''} onClick={() => setDisplayMode('standard')}><span className="mode-preview mode-preview-large"><i/><i/><i/></span><strong>常规展示</strong><small>图片按内容正常展开</small></button>
              <button type="button" className={displayMode === 'thumbnail' ? 'active' : ''} onClick={() => setDisplayMode('thumbnail')}><span className="mode-preview mode-preview-grid"><i/><i/><i/><i/></span><strong>小红书式缩略图</strong><small>信息流紧凑排列，点开看大图</small></button>
            </div>
          </div>

          <div className="form-group compose-section">
            <label className="form-label">图片 / 视频（可选，数量不限）</label>
            <div className="image-preview">
              {media.map((m, i) => (
                <div className="image-preview-item" key={i}>
                  {(m.type === 'image' || m.type === 'live') && <img src={m.url} alt="" />}
                  {m.type === 'video' && <video src={m.url} muted />}
                  {m.type === 'audio' && <span>🎙️ 语音</span>}
                  {m.type === 'file' && <span>📎 {m.name || '文件'}</span>}
                  {m.type === 'live' && <span className="media-live-badge">实况</span>}
                  <button type="button" className="image-preview-remove" onClick={() => setMedia(media.filter((_, j) => j !== i))}>×</button>
                </div>
              ))}
              <label className="upload-btn">
                <span style={{ fontSize: 24 }}>+</span><span>上传媒体</span>
                <input type="file" accept="image/*,video/*,audio/*" multiple onChange={handleFiles} style={{ display: 'none' }} />
              </label>
              <button type="button" className="upload-btn" onClick={() => setShowCamera(true)} disabled={uploading}>
                <span style={{ fontSize: 24 }}>📷</span><span>{uploading ? '上传中...' : '拍照 / 录像'}</span>
              </button>
              <RecordButton
                disabled={uploading}
                onRecorded={async (file) => {
                  setUploading(true);
                  try {
                    const res = await api.uploadMedia([file]);
                    setMedia((prev) => [...prev, { ...res.files[0], serverOnly: true }]);
                  } catch (err) { alert(`语音上传失败：${err.message}`); }
                  finally { setUploading(false); }
                }}
              />
            </div>
            <p className="anon-hint">支持图片、视频与语音（单个文件最大 40MB）；「实况」为 1 张照片 + 约 3 秒短视频的伪实况。</p>
          </div>

          <div className="form-group compose-section">
            <p style={{ fontSize: 13, color: 'var(--text-light)', margin: '4px 0' }}>发帖昵称将使用你当前的昵称「{user.nickname}」</p>
            <label className="anon-toggle">
              <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
              <span>匿名发布</span>
            </label>
            <p className="anon-hint">开启后其他同学只会看到「匿名同学」，看不到你的昵称、头像与主页入口。</p>
          </div>

          </div>
          <div className="compose-submit-panel">
            <button type="submit" className="btn btn-primary btn-block" disabled={loading || uploading}>{loading ? '发布中...' : uploading ? '媒体上传中...' : '发布动态'}</button>
            <p className="compose-review-hint">发布内容将按社区规则进入审核流程，通过后公开展示。</p>
            <p className="legal-notice">
              发布即表示你已阅读并同意
              <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议与免责声明》</button>
              ，请勿发布违法、侵权、骚扰或泄露他人隐私的内容。
            </p>
          </div>
        </form>
      </div>
      {showCamera && (
        <CameraCapture onClose={() => setShowCamera(false)} onCapture={handleCapture} />
      )}
      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />
    </div>
  );
}
