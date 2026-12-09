import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import { api, CATEGORIES } from '../api.js';
import { makeQueryKey, useCachedQuery, prefetchQuery } from '../queryCache.js';
import PostCard from '../components/PostCard.jsx';
import PinnedCarousel from '../components/PinnedCarousel.jsx';

export default function Feed() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('new');
  const [feedMode, setFeedMode] = useState('all');
  const [pagination, setPagination] = useState({ key: '', posts: [], nextPage: 2 });
  const [loadingMore, setLoadingMore] = useState(false);
  const [activityIndex, setActivityIndex] = useState(0);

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
  const activeActivity = activities[activityIndex] || activities[0] || null;
  const activityImage = activeActivity
    ? ((activeActivity.media || []).find((m) => m.type === 'image' && m.url)?.url || activeActivity.images?.[0] || null)
    : null;
  const loading = feed.loading;

  useEffect(() => { setActivityIndex(0); }, [activities.length]);
  useEffect(() => {
    if (activities.length < 2) return undefined;
    const timer = window.setInterval(() => setActivityIndex((i) => (i + 1) % activities.length), 4200);
    return () => window.clearInterval(timer);
  }, [activities.length]);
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
            <button type="button" className="btn btn-primary">🔍</button>
          </div>
        </div>

        <PinnedCarousel posts={pinned} onOpen={(id) => navigate(`/post/${id}`)} />

        <div className="hero-card" style={activityImage ? { backgroundImage: `linear-gradient(90deg, rgba(4,35,48,.88), rgba(4,35,48,.48)), url("${activityImage}")` } : undefined}>
          <div className="hero-kicker">SHISHI PENGSHAN EXPERIMENTAL SCHOOL</div>
          <div className="hero-title">鹏山校园墙</div>
          <div className="hero-slogan">以青春之我，建青春之鹏山 · 今天，校园由你发声</div>
          <div className="hero-chips">
            <span className="hero-chip">志趣高远</span>
            <span className="hero-chip">精神豪迈</span>
            <span className="hero-chip">追求自由</span>
            <span className="hero-chip">超越自我</span>
          </div>
          {activeActivity && (
            <button type="button" className="hero-activity" onClick={() => navigate(`/post/${activeActivity.id}`)} aria-label="查看近期活动">
              <span className="hero-activity-label">🎉 近期活动</span>
              <span className="hero-activity-content">{activeActivity.content?.slice(0, 72) || '点击查看活动详情'}</span>
              <span className="hero-activity-meta">{activeActivity.activity_signup_required ? '需报名' : '查看详情'}{activeActivity.signup_count ? ` · ${activeActivity.signup_count} 人报名` : ''}</span>
              {activities.length > 1 && <span className="hero-activity-count">{activityIndex + 1}/{activities.length}</span>}
            </button>
          )}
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

    </div>
  );
}
