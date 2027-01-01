import { memo, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import MediaView from './MediaView.jsx';
import ForwardModal from './ForwardModal.jsx';
import { appPrompt } from './AppDialog.jsx';
import { copyToClipboard } from '../clipboard.js';
import { AppIcon } from './IconPicker.jsx';

function PostCard({ post, layoutMode = 'single', onLikeChange, favorited: favoriteProp, onFavoriteChange }) {
  const navigate = useNavigate();
  const [likes, setLikes] = useState(post.likes);
  const [liked, setLiked] = useState(false);
  const [favorited, setFavorited] = useState(Boolean(favoriteProp ?? post.favorited));
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [forwardAnchor, setForwardAnchor] = useState(null);
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupFiles, setSignupFiles] = useState([]);
  const requirements = (() => { try { return JSON.parse(post.activity_signup_requirements || '[]'); } catch { return []; } })();
  const isSuper = localStorage.getItem('admin_token') && sessionStorage.getItem('admin_role') === 'super';

  useEffect(() => { setLikes(post.likes); }, [post.likes]);
  useEffect(() => { setFavorited(Boolean(favoriteProp ?? post.favorited)); }, [favoriteProp, post.favorited]);

  const handleLike = async (e) => {
    e.stopPropagation();
    try {
      const r = await api.likePost(post.id);
      setLiked(r.liked);
      setLikes(r.likes);
      if (onLikeChange) onLikeChange(post.id, r.likes);
    } catch (err) { alert(err.message); }
  };

  const handleFavorite = async (e) => {
    e.stopPropagation();
    if (!localStorage.getItem('token')) { alert('请先登录后收藏'); navigate('/login'); return; }
    if (favoriteBusy) return;
    setFavoriteBusy(true);
    try {
      const result = await api.favoritePost(post.id);
      const next = Boolean(result.favorited);
      setFavorited(next);
      onFavoriteChange?.(post.id, next);
    } catch (err) { alert(err.message || '收藏失败，请稍后重试'); }
    finally { setFavoriteBusy(false); }
  };

  const superDelete = async (e) => {
    e.stopPropagation();
    const reason = await appPrompt('请填写删除理由（将通知作者，并记入操作记录）：', '违反社区规范');
    if (reason === null) return;
    try {
      await api.adminDeletePost(post.id, reason);
      navigate(0);
    } catch (err) { alert(err.message); }
  };

  const submitSignup = async (e) => {
    e.stopPropagation();
    setSignupBusy(true);
    try { const uploaded = signupFiles.length ? await api.uploadMedia(signupFiles) : { files: [] }; const result = await api.signupActivity(post.id, uploaded.files || []); alert('报名成功！当前报名人数：' + result.count); setSignupFiles([]); }
    catch (err) { alert(err.message); }
    finally { setSignupBusy(false); }
  };

  const shareLink = async (e) => {
    e.stopPropagation();
    const url = `${window.location.origin}/post/${post.id}`;
    const copied = await copyToClipboard(url);
    alert(copied ? '链接已复制，可以直接粘贴分享。' : '复制失败，请检查应用的剪贴板权限后重试。');
  };

  return (
    <div className={`post-card ${layoutMode === 'grid' ? 'post-card-grid' : ''}`} onClick={() => navigate(`/post/${post.id}`)}>
      {post.category === '活动' && (
      <MediaView
        media={post.media}
        images={post.images}
        stacked
        fullImage
        onImageClick={() => navigate(`/post/${post.id}`)}
        onVideoClick={() => navigate(`/post/${post.id}`)}
      />
      )}

      {post.category !== '活动' && layoutMode !== 'grid' && (
        <MediaView media={post.media} images={post.images} stacked onImageClick={() => navigate(`/post/${post.id}`)} onVideoClick={() => navigate(`/post/${post.id}`)} />
      )}

      <div className="post-meta">
        <span className={`post-cat cat-${post.category}`}>{post.category}</span>
        {post.is_staff && (
          <span className="anon-badge" style={{ color: post.staff_role === 'super' ? 'var(--danger)' : 'var(--primary-dark)' }}>
            {post.staff_role === 'super' ? '超级管理员发布' : '管理员发布'}
          </span>
        )}
        {post.is_anonymous && <span className="anon-badge">匿名</span>}
        {post.activity_signup_required && <span className="anon-badge">需报名</span>}
        <span className="post-time">{post.created_at}</span>
      </div>

      <div className="post-content">{post.content}</div>

      {post.quote_post_id && (
        <div className="quote-card" onClick={(e) => { e.stopPropagation(); navigate(`/post/${post.quote_post_id}`); }}>
          <div className="quote-head"><AppIcon name="Paperclip" size={14}/> 引用 @{post.quote_nickname || '同学'} · {post.quote_category || '帖子'}</div>
          <div className="quote-body">{post.quote_content?.slice(0, 80) || '（原帖内容已删除）'}</div>
        </div>
      )}

      {post.tags && post.tags.length > 0 && (
        <div>{post.tags.map((t, i) => <span key={i} className="tag-chip">#{t}</span>)}</div>
      )}

      {post.category !== '活动' && layoutMode === 'grid' && (
        <MediaView media={post.media} images={post.images} stacked onImageClick={() => navigate(`/post/${post.id}`)} onVideoClick={() => navigate(`/post/${post.id}`)} />
      )}

      {post.activity_signup_required && (
        <div className="activity-signup-line" onClick={e=>e.stopPropagation()}>
          <AppIcon name="Ticket" size={15}/> 该活动需报名 · {post.signup_count || 0} 人已报名
          {requirements.length > 0 && <div className="anon-hint">需上传：{requirements.join('、')}</div>}
          <input type="file" multiple style={{display:'block',maxWidth:'100%',marginTop:8}} onChange={e=>setSignupFiles(Array.from(e.target.files || []))}/>
          {signupFiles.length > 0 && <small>已选择 {signupFiles.length} 个文件</small>}
          <button type="button" className="btn btn-primary" style={{marginTop:8}} disabled={signupBusy} onClick={submitSignup}>{signupBusy?'提交中...':'提交报名'}</button>
        </div>
      )}

      <div className="post-footer">
        <button className={`post-action ${liked ? 'liked' : ''}`} onClick={handleLike}>
          <AppIcon name="Heart" size={17}/><span>{likes}</span>
        </button>
        <button type="button" className={`post-action ${favorited ? 'liked' : ''}`} onClick={handleFavorite} disabled={favoriteBusy} aria-label={favorited ? '取消收藏' : '收藏帖子'}><AppIcon name="Bookmark" size={17}/><span>{favoriteBusy ? '处理中' : (favorited ? '已收藏' : '收藏')}</span></button>
        <span className="post-action"><AppIcon name="MessageCircle" size={16}/><span>评论</span></span>
        <span className="post-action"><AppIcon name="Eye" size={16}/><span>{post.views || 0}</span></span>
        <button className="post-action" onClick={shareLink}><AppIcon name="Link" size={16}/></button>
        <button className="post-action" onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setForwardAnchor({ top: r.top, bottom: r.bottom, left: r.left, width: r.width }); setForwarding(true); }}><AppIcon name="Share2" size={16}/><span>转发</span></button>
        <button className="post-action" onClick={(e) => { e.stopPropagation(); navigate(`/create?quote=${post.id}`); }}><AppIcon name="Pencil" size={16}/><span>引用</span></button>
        {isSuper && <button className="post-action" onClick={superDelete} style={{ color: 'var(--danger)' }}><AppIcon name="Trash2" size={16}/><span>超管删除</span></button>}
        {!post.is_anonymous && post.user_id ? (
          <span className="post-author" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
            onClick={(e) => { e.stopPropagation(); navigate(`/profile/${post.user_id}`); }}>
            <span className="post-avatar">
              {post.avatar ? <img src={post.avatar} alt="" /> : (post.nickname || '?')[0]}
            </span>
            {post.custom_tag && (
              <span className="user-custom-tag" style={{ color: post.tag_color || 'var(--primary)' }}>{post.custom_tag}</span>
            )}
            <span className="post-nick">@{post.nickname}</span>
          </span>
        ) : (
          <span className="post-nick" style={{ marginLeft: 'auto' }}>匿名同学</span>
        )}
      </div>

      {forwarding && (
        <ForwardModal anchor={forwardAnchor} share={{ type: 'post', id: post.id }} onClose={() => setForwarding(false)} />
      )}
    </div>
  );
}

export default memo(PostCard);
