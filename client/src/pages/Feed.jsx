import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import { QRCodeSVG } from 'qrcode.react';
import { api, CATEGORIES } from '../api.js';
import { makeQueryKey, useCachedQuery, prefetchQuery } from '../queryCache.js';
import PostCard from '../components/PostCard.jsx';
import PinnedCarousel from '../components/PinnedCarousel.jsx';
import Portal from '../components/Portal.jsx';

export default function Feed() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('new');
  const [feedMode, setFeedMode] = useState('all');
  const [showQR, setShowQR] = useState(false);
  const [pagination, setPagination] = useState({ key: '', posts: [], nextPage: 2 });
  const [loadingMore, setLoadingMore] = useState(false);
  const homeUrl = user?.uid ? `${window.location.origin}/profile/${encodeURIComponent(user.uid)}` : '';

  const feedParams = { category, page: 1, pageSize: 20, sort, excludePinned: 1, ...(feedMode === 'following' ? { following: 1 } : {}) };
  const feedKey = makeQueryKey('posts', feedParams);
  const feed = useCachedQuery(feedKey, () => api.getPosts(feedParams));
  const pinnedQuery = useCachedQuery('posts:pinned', () => api.getPinnedPosts());
  const categoriesQuery = useCachedQuery('categories', () => api.getCategories());
  const activityParams = { category: '活动', page: 1, pageSize: 5, sort: 'new' };
  const activitiesQuery = useCachedQuery(makeQueryKey('posts', activityParams), () => api.getPosts(activityParams));

  const firstPosts = feed.data?.posts || [];
  const extraPosts = pagination.key === feedKey ? pagination.posts : [];
  const seen = new Set();
  const posts = [...firstPosts, ...extraPosts].filter((post) => {
    if (seen.has(post.id)) return false;
    seen.add(post.id);
    return true;
  });
  const pinned = pinnedQuery.data || [];
  const categories = Array.isArray(categoriesQuery.data) && categoriesQuery.data.length ? categoriesQuery.data : CATEGORIES;
  const activities = activitiesQuery.data?.posts || [];
  const loading = feed.loading;
  const hasMore = feed.data ? posts.length < Number(feed.data.total || 0) : true;

  const loadMore = async () => {
    if (loadingMore) return;
    const curPage = pagination.key === feedKey ? pagination.nextPage : 2;
    setLoadingMore(true);
    try {
      const data = await prefetchQuery(
        makeQueryKey('posts', { ...feedParams, page: curPage }),
        () => api.getPosts({ ...feedParams, page: curPage }),
        { maxAge: 0 }
      );
      if (!data) return;
      setPagination((prev) => {
        const base = prev.key === feedKey ? prev : { posts: [], nextPage: 2 };
        const ids = new Set([...firstPosts, ...base.posts].map((post) => post.id));
        const unique = (data.posts || []).filter((post) => !ids.has(post.id));
        return { key: feedKey, posts: [...base.posts, ...unique], nextPage: curPage + 1 };
      });
    } catch (e) { console.error(e); }
    finally { setLoadingMore(false); }
  };

  // 回到前台时后台刷新，缓存内容保持显示，不再清空信息流。
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') { feed.reload(); pinnedQuery.reload(); }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [feed.reload, pinnedQuery.reload]);

  const onLikeChange = useCallback((id, likes) => {
    feed.updateData((current) => ({
      ...current,
      posts: (current.posts || []).map((post) => post.id === id ? { ...post, likes } : post),
    }));
    setPagination((prev) => ({ ...prev, posts: prev.posts.map((post) => post.id === id ? { ...post, likes } : post) }));
  }, [feed.updateData]);

  return (
    <div className="page">
      <div className="container">
        {/* 搜索栏优先展示在页面最顶部 */}
        <div className="top-search-wrap">
          <div className="search-bar search-trigger" onClick={() => navigate('/search')}>
            <input placeholder="搜索帖子内容、标签或同学..." readOnly />
            <button type="button" className="btn btn-secondary qr-share-btn" onClick={(e) => { e.stopPropagation(); if (!user?.uid) { navigate("/login"); return; } setShowQR(true); }} title="分享我的账号主页">分享我的主页</button>
            <button type="button" className="btn btn-primary">🔍</button>
          </div>
        </div>

        <PinnedCarousel posts={pinned} onOpen={(id) => navigate(`/post/${id}`)} />

        <div className="hero-card">
          <div className="hero-kicker">SHISHI PENGSHAN EXPERIMENTAL SCHOOL</div>
          <div className="hero-title">鹏山校园墙</div>
          <div className="hero-slogan">以青春之我，建青春之鹏山 · 今天，校园由你发声</div>
          <div className="hero-chips">
            <span className="hero-chip">志趣高远</span>
            <span className="hero-chip">精神豪迈</span>
            <span className="hero-chip">追求自由</span>
            <span className="hero-chip">超越自我</span>
          </div>
        </div>

        <div className="feed-mode-tabs" role="tablist" aria-label="动态范围">
          <button type="button" className={`feed-mode-tab ${feedMode === 'all' ? 'active' : ''}`} onClick={() => { setFeedMode('all'); setPagination({ key: '', posts: [], nextPage: 2 }); }}>🌐 推荐</button>
          <button type="button" className={`feed-mode-tab ${feedMode === 'following' ? 'active' : ''}`} onClick={() => { if (!localStorage.getItem('token')) { navigate('/login'); return; } setFeedMode('following'); setPagination({ key: '', posts: [], nextPage: 2 }); }}>❤️ 关注</button>
        </div>
        <div className={`feed-toolbar feed-transition ${feedMode === 'following' ? 'following-mode' : ''}`}>
          <div className="toolbar-scroll">
            <button className={`sort-tab ${sort === 'new' ? 'active' : ''}`} onClick={() => setSort('new')}>🆕 最新</button>
            <button className={`sort-tab ${sort === 'hot' ? 'active' : ''}`} onClick={() => setSort('hot')}>🔥 最热</button>
            <span className="toolbar-divider" />
            <button className={`cat-tab ${category === 'all' ? 'active' : ''}`} onClick={() => setCategory('all')}>🌟 全部</button>
            {categories.map((c) => (
              <button key={c.name} className={`cat-tab ${category === c.name ? 'active' : ''}`} onClick={() => setCategory(c.name)}>{c.icon} {c.name}</button>
            ))}
          </div>
        </div>

        {/* 活动区域需要下滑/上滑才能看到；点击活动标签可进入评论区互动 */}
        {activities.length > 0 && (
          <div className="activity-strip">
            <div className="activity-strip-head">
              <span className="activity-strip-title">🎉 近期活动</span>
              <button type="button" className="btn-text" onClick={() => setCategory('活动')}>查看全部</button>
            </div>
            <div className="activity-cards">
              {activities.map((a) => (
                <button key={a.id} className="activity-card" onClick={() => navigate(`/post/${a.id}`)}>
                  <span className="activity-tag">🎉 活动</span>
                  <span className="activity-text">{a.content?.slice(0, 60) || '点击查看活动详情'}</span>
                  {a.activity_signup_required && <span className="activity-tag">需报名</span>}
                  {!!a.signup_count && <span className="activity-signup-meta">{a.signup_count} 人报名</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="feed-list">
          {loading && posts.length === 0 ? <div className="loading">加载中...</div> :
            posts.length === 0 ? (
              <div className="empty"><div className="empty-icon">📭</div><div>{feedMode === 'following' ? '你关注的人还没有发布动态' : '还没有帖子，快来发第一条吧！'}</div></div>
            ) : posts.map((p) => <PostCard key={p.id} post={p} onLikeChange={onLikeChange} />)
          }
          {loadingMore && posts.length > 0 && <div className="loading">加载更多...</div>}
          {!loading && !loadingMore && hasMore && posts.length > 0 && (
            <button className="btn btn-secondary btn-block" onClick={loadMore}>加载更多</button>
          )}
        </div>
      </div>

      {showQR && (
        <Portal><div className="modal-overlay" onClick={() => setShowQR(false)}>
          <div className="modal-box qr-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginBottom: 6 }}>分享我的校园墙主页</h3>
            <p className="anon-hint" style={{ marginBottom: 14 }}>扫码直接打开你的个人账号主页</p>
            <div className="qr-code-wrap"><QRCodeSVG value={homeUrl} size={190} level="M" /></div>
            <p style={{ fontSize: 12, color: 'var(--text-light)', margin: '10px 0 14px', wordBreak: 'break-all' }}>{homeUrl}</p>
            <button className="btn btn-primary btn-block" onClick={async () => {
              try {
                if (navigator.share) await navigator.share({ title: `${user?.nickname || '校园墙用户'}的校园墙主页`, text: '来校园墙看看我的主页', url: homeUrl });
                else { await navigator.clipboard.writeText(homeUrl); alert('个人主页链接已复制'); }
              } catch {}
            }}>分享我的个人主页链接</button>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
