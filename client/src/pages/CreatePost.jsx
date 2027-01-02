import { useState, useRef, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, EMOJIS } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import CameraCapture from '../components/CameraCapture.jsx';
import RecordButton from '../components/RecordButton.jsx';
import AgreementModal from '../components/AgreementModal.jsx';
import { AppIcon } from '../components/IconPicker.jsx';

const MAX_FILE_SIZE = 40 * 1024 * 1024;
const MAX_FILES = 100;

function mediaKind(file) {
  const mime = String(file?.type || '').toLowerCase();
  const name = String(file?.name || '').toLowerCase();
  if (mime.startsWith('image/') || /\.(jpe?g|png|gif|webp|bmp|heic|heif)$/.test(name)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|3gp|3g2|webm|mkv|avi|flv|wmv|mpg|mpeg|ts|mts|m2ts|ogv|vob|asf|f4v)$/.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(m4a|mp3|aac|wav|ogg|amr|webm)$/.test(name)) return 'audio';
  return 'file';
}

function fileWithFallbackName(file, kind) {
  if (file.name) return file;
  const ext = kind === 'image' ? 'jpg' : kind === 'video' ? 'mp4' : kind === 'audio' ? 'webm' : 'bin';
  try { return new File([file], 'campus-upload-' + Date.now() + '.' + ext, { type: file.type || (kind === 'image' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/octet-stream') }); }
  catch { return file; }
}

export default function CreatePost() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, loading: authLoading, refreshUser, logout } = useAuth();
  const [content, setContent] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState([]);
  const [media, setMedia] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [mentionList, setMentionList] = useState([]);
  const [quote, setQuote] = useState(null);
  const textareaRef = useRef(null);
  const mediaRef = useRef(media);
  mediaRef.current = media;

  useEffect(() => () => {
    mediaRef.current.forEach((item) => {
      if (item.preview && item.preview.startsWith('blob:')) URL.revokeObjectURL(item.preview);
    });
  }, []);

  useEffect(() => {
    const qid = searchParams.get('quote');
    if (!qid) return;
    let active = true;
    api.getPost(qid).then((d) => {
      if (!active) return;
      const p = d.post || d;
      setQuote({ id: Number(qid), content: p.content || '', nickname: p.nickname || '', category: p.category || '' });
    }).catch(() => {});
    return () => { active = false; };
  }, [searchParams]);

  const addFiles = (incoming) => {
    const selected = Array.from(incoming || []);
    if (!selected.length) return;
    setMedia((current) => {
      const room = Math.max(0, MAX_FILES - current.length);
      const accepted = [];
      for (const raw of selected) {
        if (accepted.length >= room) break;
        if (!raw || !raw.size) continue;
        if (raw.size > MAX_FILE_SIZE) {
          alert('文件「' + (raw.name || '未命名') + '」超过 40MB，请压缩后再上传。');
          continue;
        }
        const kind = mediaKind(raw);
        const file = fileWithFallbackName(raw, kind);
        const preview = kind === 'image' || kind === 'video' || kind === 'audio' ? URL.createObjectURL(file) : '';
        accepted.push({ id: Date.now() + '-' + Math.random().toString(16).slice(2), file, kind, preview, name: file.name || '媒体文件' });
      }
      if (selected.length > room) alert('单条动态最多添加 100 个文件。');
      return [...current, ...accepted];
    });
  };

  const removeMedia = (id) => {
    setMedia((current) => {
      const target = current.find((item) => item.id === id);
      if (target?.preview) URL.revokeObjectURL(target.preview);
      return current.filter((item) => item.id !== id);
    });
  };

  const addTag = () => {
    const value = tagInput.trim().replace(/^#/, '');
    if (!value) return;
    if (tags.includes(value)) { setTagInput(''); return; }
    if (tags.length >= 5) { alert('最多添加 5 个标签'); return; }
    setTags((current) => [...current, value]);
    setTagInput('');
  };

  const changeContent = (event) => {
    const value = event.target.value;
    setContent(value);
    const cursor = event.target.selectionStart;
    const match = value.slice(0, cursor).match(/@([a-zA-Z0-9_\u4e00-\u9fa5]{1,20})$/);
    if (!match) { setMentionList([]); return; }
    api.searchUsers(match[1]).then((users) => setMentionList(Array.isArray(users) ? users : [])).catch(() => setMentionList([]));
  };

  const insertMention = (username) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const cursor = textarea.selectionStart;
    const before = content.slice(0, cursor).replace(/@([a-zA-Z0-9_\u4e00-\u9fa5]{0,20})$/, '@' + username + ' ');
    const next = before + content.slice(cursor);
    setContent(next);
    setMentionList([]);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(before.length, before.length);
    });
  };

  const captureMedia = ({ type, photoBlob, videoBlob, file }) => {
    if (file) { addFiles([file]); return; }
    if (type === 'image' && photoBlob) {
      addFiles([new File([photoBlob], 'camera-' + Date.now() + '.jpg', { type: 'image/jpeg' })]);
      return;
    }
    if (type === 'video' && videoBlob) {
      const ext = String(videoBlob.type || '').includes('mp4') ? 'mp4' : 'webm';
      addFiles([new File([videoBlob], 'camera-' + Date.now() + '.' + ext, { type: videoBlob.type || 'video/webm' })]);
      return;
    }
    if (type === 'live' && photoBlob && videoBlob) {
      const ext = String(videoBlob.type || '').includes('mp4') ? 'mp4' : 'webm';
      addFiles([
        new File([photoBlob], 'live-photo-' + Date.now() + '.jpg', { type: 'image/jpeg' }),
        new File([videoBlob], 'live-motion-' + Date.now() + '.' + ext, { type: videoBlob.type || 'video/webm' }),
      ]);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (loading) return;
    if (!localStorage.getItem('token')) {
      alert('当前登录凭据不存在，请重新登录后再发布。');
      logout();
      navigate('/login');
      return;
    }
    if (!content.trim() && media.length === 0) {
      alert('请填写动态内容或添加至少一个媒体文件。');
      return;
    }
    setLoading(true);
    try {
      // 一次请求完成身份验证、媒体上传和帖子创建；不再先传媒体再二次提交 URL。
      const body = new FormData();
      body.append('content', content.trim());
      body.append('anonymous', anonymous ? 'true' : 'false');
      body.append('tags', JSON.stringify(tags));
      body.append('displayMode', 'standard');
      if (quote?.id) body.append('quotePostId', String(quote.id));
      media.forEach((item) => body.append('media', item.file, item.file.name));
      const result = await api.createPost(body);
      mediaRef.current.forEach((item) => {
        if (item.preview && item.preview.startsWith('blob:')) URL.revokeObjectURL(item.preview);
      });
      setMedia([]);
      alert(result.message || '发布成功');
      navigate('/');
    } catch (error) {
      if (error.status === 401) {
        logout();
        alert('登录凭据已失效，请重新登录后再发布。');
        navigate('/login');
      } else {
        alert(error.message || '发布失败，请稍后重试。');
      }
    } finally {
      setLoading(false);
    }
  };

  if (authLoading) {
    return <div className="page"><div className="container" style={{ padding: 40, textAlign: 'center' }}>正在确认登录状态…</div></div>;
  }
  if (!user) {
    return (
      <div className="page">
        <div className="container" style={{ maxWidth: 520, margin: '70px auto', padding: 24, textAlign: 'center', borderRadius: 22, background: 'var(--card-bg)', border: '1px solid var(--border-color)' }}>
          <div style={{ fontSize: 42 }}><AppIcon name="LockKeyhole" size={42}/></div>
          <h2>登录后发布动态</h2>
          <p style={{ color: 'var(--text-light)' }}>请先登录账号，登录后即可发布文字、图片、视频和语音。</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/login')}>前往登录</button>
        </div>
      </div>
    );
  }

  return (
    <div className="page" style={{ paddingBottom: 36 }}>
      <div className="container" style={{ maxWidth: 760, margin: '0 auto', padding: '18px 14px 30px' }}>
        <header style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, marginBottom: 18 }}>
          <div>
            <div style={{ color: 'var(--primary)', fontSize: 11, fontWeight: 800, letterSpacing: 2 }}>CAMPUS WALL · CREATE</div>
            <h1 className="page-title" style={{ margin: '5px 0' }}>发布动态</h1>
            <p style={{ color: 'var(--text-light)', fontSize: 13, margin: 0 }}>分享校园里的新鲜事与值得记录的瞬间。</p>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-light)', whiteSpace: 'nowrap' }}>{content.length}/3000</div>
        </header>

        <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
          <section style={{ padding: 16, borderRadius: 22, background: 'var(--card-bg)', border: '1px solid var(--border-color)', boxShadow: '0 8px 28px rgba(0,0,0,.06)' }}>
            {quote && (
              <div style={{ padding: 12, borderRadius: 14, marginBottom: 14, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: 'var(--text-light)' }}>
                  <span>引用 @{quote.nickname || '同学'} · {quote.category || '帖子'}</span>
                  <button type="button" className="btn-text" onClick={() => setQuote(null)}>取消引用</button>
                </div>
                <div style={{ marginTop: 7, fontSize: 13 }}>{quote.content.slice(0, 160) || '（原帖没有文字内容）'}</div>
              </div>
            )}

            <label htmlFor="new-post-content" style={{ display: 'block', fontWeight: 750, marginBottom: 10 }}>这一刻想说什么？</label>
            <div style={{ position: 'relative' }}>
              <textarea
                id="new-post-content"
                ref={textareaRef}
                value={content}
                onChange={changeContent}
                maxLength={3000}
                rows={7}
                placeholder="写下你的校园日常… 输入 @ 可以提及同学"
                style={{ width: '100%', resize: 'vertical', minHeight: 150, padding: 14, borderRadius: 16, border: '1px solid var(--border-color)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', outline: 'none', font: 'inherit', lineHeight: 1.7, boxSizing: 'border-box' }}
              />
              {mentionList.length > 0 && (
                <div style={{ position: 'absolute', zIndex: 20, left: 8, right: 8, top: '100%', maxHeight: 190, overflowY: 'auto', padding: 6, borderRadius: 14, background: 'var(--card-bg)', border: '1px solid var(--border-color)', boxShadow: '0 12px 32px rgba(0,0,0,.16)' }}>
                  {mentionList.map((person) => (
                    <button key={person.uid} type="button" onClick={() => insertMention(person.username)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, padding: 9, border: 0, borderRadius: 10, background: 'transparent', color: 'var(--text-primary)', textAlign: 'left' }}>
                      <span style={{ width: 28, height: 28, borderRadius: '50%', overflow: 'hidden', display: 'grid', placeItems: 'center', background: 'var(--bg-secondary)' }}>
                        {person.avatar ? <img src={person.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (person.nickname || '?').slice(0, 1)}
                      </span>
                      <span>@{person.username}</span><small style={{ color: 'var(--text-light)' }}>{person.nickname}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 9 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setShowEmoji((v) => !v)}><AppIcon name="Smile" size={17}/> 添加表情</button>
              <span style={{ fontSize: 12, color: 'var(--text-light)' }}>{content.length} / 3000</span>
            </div>
            {showEmoji && (
              <div className="emoji-picker" style={{ marginTop: 10 }}>
                {EMOJIS.map((emoji, index) => <button key={index} type="button" onClick={() => setContent((value) => value + emoji)}>{emoji}</button>)}
              </div>
            )}
          </section>

          <details className="create-option-panel">
            <summary><span><AppIcon name="Paperclip" size={17}/> 添加媒体</span><small>{media.length ? `${media.length} 项已选择` : '照片、视频或语音（可选）'}</small></summary>
            <div className="create-option-content">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 9, marginBottom: 12 }}>
              <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
                ＋ 选择媒体
                <input type="file" accept="image/*,video/*,audio/*" multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ''; }} />
              </label>
              <button type="button" className="btn btn-secondary" onClick={() => setShowCamera(true)}><AppIcon name="Camera" size={17}/> 拍照 / 录像</button>
              <RecordButton disabled={loading} onRecorded={(file) => addFiles([file])} />
            </div>

            {media.length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(112px,1fr))', gap: 10 }}>
                {media.map((item) => (
                  <div key={item.id} style={{ position: 'relative', minWidth: 0, overflow: 'hidden', borderRadius: 14, border: '1px solid var(--border-color)', background: 'var(--bg-secondary)' }}>
                    {item.kind === 'image' && item.preview ? <img src={item.preview} alt={item.name} style={{ width: '100%', height: 112, objectFit: 'cover', display: 'block' }} /> : null}
                    {item.kind === 'video' && item.preview ? <video src={item.preview} muted playsInline preload="metadata" style={{ width: '100%', height: 112, objectFit: 'cover', display: 'block' }} /> : null}
                    {item.kind === 'audio' ? <div style={{ height: 112, display: 'grid', placeItems: 'center', fontSize: 30 }}><AppIcon name="Mic" size={30}/></div> : null}
                    {item.kind === 'file' ? <div style={{ height: 112, display: 'grid', placeItems: 'center', padding: 8, textAlign: 'center', fontSize: 12 }}><AppIcon name="Paperclip" size={24}/><span>{item.name}</span></div> : null}
                    <div style={{ padding: '6px 7px', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</div>
                    <button type="button" onClick={() => removeMedia(item.id)} aria-label="移除媒体" style={{ position: 'absolute', top: 5, right: 5, width: 26, height: 26, border: 0, borderRadius: 20, color: '#fff', background: 'rgba(0,0,0,.68)', fontSize: 18 }}>×</button>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ padding: '22px 12px', textAlign: 'center', borderRadius: 15, border: '1px dashed var(--border-color)', color: 'var(--text-light)', fontSize: 13 }}>
                还没有添加媒体。可一次选择多张图片、视频或语音。
              </div>
            )}
            <p style={{ color: 'var(--text-light)', fontSize: 12, lineHeight: 1.6, margin: '11px 0 0' }}>单个文件最大 40MB，最多 100 个。选择完成后会在点击发布时一次性上传，不会提前单独上传媒体。</p>
            </div>
          </details>

          <details className="create-option-panel">
            <summary><span><AppIcon name="Settings" size={17}/> 更多设置</span><small>{tags.length ? `${tags.length} 个话题` : '话题标签、匿名发布'}</small></summary>
            <div className="create-option-content">
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={tagInput} onChange={(event) => setTagInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addTag(); } }} placeholder="例如：校园生活" style={{ flex: 1, minWidth: 0, padding: 11, borderRadius: 12, border: '1px solid var(--border-color)', background: 'var(--bg-secondary)', color: 'var(--text-primary)' }} />
              <button type="button" className="btn btn-secondary" onClick={addTag}>添加</button>
            </div>
            {tags.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginTop: 10 }}>{tags.map((tag) => <button type="button" key={tag} onClick={() => setTags((current) => current.filter((value) => value !== tag))} style={{ border: '1px solid var(--border-color)', borderRadius: 99, padding: '6px 10px', background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>#{tag} ×</button>)}</div>}
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border-color)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontWeight: 650 }}>
                <input type="checkbox" checked={anonymous} onChange={(event) => setAnonymous(event.target.checked)} />
                匿名发布
              </label>
              <p style={{ color: 'var(--text-light)', fontSize: 12, margin: '7px 0 0' }}>开启后，其他同学看到的是「匿名同学」，不会显示你的昵称、头像和主页入口。</p>
              <p style={{ color: 'var(--text-light)', fontSize: 12, margin: '9px 0 0' }}>当前发帖昵称：{user.nickname || user.username || '校园墙用户'}</p>
            </div>
            </div>
          </details>

          <section style={{ padding: 15, borderRadius: 20, background: 'var(--card-bg)', border: '1px solid var(--border-color)' }}>
            <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
              {loading ? '正在上传媒体并发布…' : '发布动态'}
            </button>
            <p style={{ color: 'var(--text-light)', fontSize: 12, textAlign: 'center', lineHeight: 1.6, margin: '10px 0 4px' }}>发布即表示你同意社区规则。请勿发布违法、侵权、骚扰或泄露他人隐私的内容。</p>
            <div style={{ textAlign: 'center' }}><button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>查看《用户协议与免责声明》</button></div>
          </section>
        </form>
      </div>

      {showCamera && <CameraCapture user={user} onClose={() => setShowCamera(false)} onCapture={captureMedia} />}
      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />
    </div>
  );
}
