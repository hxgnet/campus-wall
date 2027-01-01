import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import { api, CATEGORIES } from '../api.js';
import { makeQueryKey, useCachedQuery, prefetchQuery } from '../queryCache.js';
import PostCard from '../components/PostCard.jsx';
import PinnedCarousel from '../components/PinnedCarousel.jsx';
import Portal from '../components/Portal.jsx';
import { AppIcon } from '../components/IconPicker.jsx';


function FeedPostSkeleton() {
  return (
    <div className="feed-skeleton-list" aria-label="正在加载帖子">
      {[0, 1, 2].map((item) => (
        <article className="post-card feed-skeleton-card" key={item}>
          <div className="feed-skeleton-author"><i className="feed-skeleton-block feed-skeleton-avatar" /><div className="feed-skeleton-grow"><i className="feed-skeleton-block feed-skeleton-line medium" /><i className="feed-skeleton-block feed-skeleton-line short" /></div></div>
          <i className="feed-skeleton-block feed-skeleton-media" />
          <i className="feed-skeleton-block feed-skeleton-line long" />
          <i className="feed-skeleton-block feed-skeleton-line medium" />
          <div className="feed-skeleton-actions"><i className="feed-skeleton-block feed-skeleton-action" /><i className="feed-skeleton-block feed-skeleton-action" /><i className="feed-skeleton-block feed-skeleton-action" /></div>
        </article>
      ))}
    </div>
  );
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function normalizePost(post) {
  if (!post || typeof post !== 'object') return null;
  return {
    ...post,
    media: asArray(post.media),
    images: asArray(post.images),
    tags: asArray(post.tags),
  };
}

function getActivityImage(post) {
  const parseList = (value) => {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; }
      catch { return value.trim() ? [value.trim()] : []; }
    }
    return [];
  };
  const media = parseList(post?.media);
  const images = parseList(post?.images);
  const candidates = [
    ...media.filter((item) => typeof item === 'string' || ['image', 'photo', 'live'].includes(item?.type)),
    ...images,
    post?.cover_image, post?.coverImage, post?.image,
  ];
  for (const item of candidates) {
    const url = typeof item === 'string' ? item : (item?.url || item?.src);
    if (typeof url === 'string' && url.trim()) return url.trim();
  }
  return null;
}

export default function Feed() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('new');
  const [feedMode, setFeedMode] = useState(() => searchParams.get('feed') === 'following' ? 'following' : 'all');
  const changeFeedMode = (mode) => {
    setFeedMode(mode);
    const next = new URLSearchParams(searchParams);
    if (mode === 'following') next.set('feed', 'following');
    else next.delete('feed');
    setSearchParams(next, { replace: true });
    setPagination({ key: '', posts: [], nextPage: 2 });
  };
  // 首页帖子布局：双列卡片或单列完整卡片。
  const [feedLayoutMode, setFeedLayoutMode] = useState(() => { try { return localStorage.getItem('campus-wall:feed-layout') === 'grid' ? 'grid' : 'single'; } catch { return 'single'; } });
  const changeFeedLayout = (mode) => { setFeedLayoutMode(mode); try { localStorage.setItem('campus-wall:feed-layout', mode); } catch {} };
  const [pagination, setPagination] = useState({ key: '', posts: [], nextPage: 2 });
  const [loadingMore, setLoadingMore] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState(() => new Set());
  const [activityIndex, setActivityIndex] = useState(0);
  const [showHighlights, setShowHighlights] = useState(false);
  const [announcements, setAnnouncements] = useState([]);
  const [announcementIndex, setAnnouncementIndex] = useState(0);
  const [announcementPopup, setAnnouncementPopup] = useState(null);
  const [announcementQueue, setAnnouncementQueue] = useState([]);
  const swipeStart = useRef(null);
  const categoryTrackRef = useRef(null);
  const [categoryIndicator, setCategoryIndicator] = useState({ x: 0, width: 0, visible: false });

  useEffect(() => { setFeedMode(searchParams.get('feed') === 'following' ? 'following' : 'all'); }, [searchParams]);

  const feedParams = { category, page: 1, pageSize: 20, sort, excludePinned: 1, ...(feedMode === 'following' ? { following: 1 } : {}) };
  const feedKey = makeQueryKey('posts', feedParams);
  const feed = useCachedQuery(feedKey, () => api.getPosts(feedParams), { staleWhileRevalidate: true, staleTime: 5 * 60 * 1000 });
  const pinnedQuery = useCachedQuery('posts:pinned', () => api.getPinnedPosts(), { staleWhileRevalidate: true, staleTime: 10 * 60 * 1000 });
  const categoriesQuery = useCachedQuery('categories', () => api.getCategories(), { staleWhileRevalidate: true, staleTime: 60 * 60 * 1000 });
  const activityParams = { category: '活动', page: 1, pageSize: 5, sort: 'new' };
  const activitiesQuery = useCachedQuery(makeQueryKey('posts', activityParams), () => api.getPosts(activityParams), { staleWhileRevalidate: true, staleTime: 5 * 60 * 1000 });

  useEffect(() => {
    let active = true;
    if (!user?.uid) { setFavoriteIds(new Set()); return undefined; }
    api.getFavorites().then((items) => {
      if (active) setFavoriteIds(new Set((items || []).map((item) => String(item.id))));
    }).catch((error) => console.warn('读取收藏状态失败', error));
    return () => { active = false; };
  }, [user?.uid]);

  const firstPosts = asArray(feed.data?.posts).map(normalizePost).filter(Boolean);
  const extraPosts = pagination.key === feedKey ? asArray(pagination.posts).map(normalizePost).filter(Boolean) : [];
  const seen = new Set();
  const posts = [...firstPosts, ...extraPosts].filter((post) => {
    if (seen.has(post.id)) return false;
    seen.add(post.id);
    return true;
  });
  const pinnedSource = Array.isArray(pinnedQuery.data) ? pinnedQuery.data : asArray(pinnedQuery.data?.posts);
  const pinned = pinnedSource.map(normalizePost).filter(Boolean);
  const categories = Array.isArray(categoriesQuery.data) && categoriesQuery.data.length
    ? categoriesQuery.data.filter((item) => item && typeof item === 'object' && typeof item.name === 'string')
    : CATEGORIES;
  const activities = asArray(activitiesQuery.data?.posts).map(normalizePost).filter(Boolean);
  // 活动轮播只展示确实带图片的活动，避免出现空白图层的活动卡片。
  const activitiesWithImages = activities.filter((post) => !!getActivityImage(post));
  useEffect(() => {
    const track = categoryTrackRef.current;
    if (!track) return;
    const active = track.querySelector('.cat-tab.active');
    if (!active) return;
    setCategoryIndicator({ x: active.offsetLeft, width: active.offsetWidth, visible: true });
  }, [category, categories]);
  // 第 0 张恢复鹏山校园墙品牌页，其余位置轮播活动。
  const carouselCount = activitiesWithImages.length + 1;
  const activeActivity = activityIndex > 0 ? activitiesWithImages[activityIndex - 1] : null;
  const activityImage = activeActivity ? getActivityImage(activeActivity) : null;
  const loading = feed.loading;

  useEffect(() => { setActivityIndex(0); }, [activities.length]);
  useEffect(() => {
    let alive = true;
    api.getAnnouncements().then(items => {
      if (!alive) return;
      const list = asArray(items?.announcements || items);
      setAnnouncements(list);
      const pending = list.filter(item => item && !item.dismissed && !localStorage.getItem('campus-wall:announcement-seen:' + item.id));
      if (pending.length) { setAnnouncementPopup(pending[0]); setAnnouncementQueue(pending.slice(1)); }
    }).catch(() => {});
    return () => { alive = false; };
  }, [user?.uid]);
  useEffect(() => {
    if (announcements.length < 2) return undefined;
    const timer = window.setInterval(() => setAnnouncementIndex(i => (i + 1) % announcements.length), 4500);
    return () => window.clearInterval(timer);
  }, [announcements.length]);
  const closeAnnouncement = async () => {
    const item = announcementPopup;
    setAnnouncementPopup(null);
    if (!item) return;
    localStorage.setItem('campus-wall:announcement-seen:' + item.id, '1');
    if (user?.uid) { try { await api.dismissAnnouncement(item.id); } catch {} }
    if (announcementQueue.length) { setAnnouncementPopup(announcementQueue[0]); setAnnouncementQueue(queue => queue.slice(1)); }
  };
  useEffect(() => {
    if (carouselCount < 2) return undefined;
    const timer = window.setInterval(() => setActivityIndex((i) => (i + 1) % carouselCount), 5000);
    return () => window.clearInterval(timer);
  }, [carouselCount]);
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
        const unique = asArray(data.posts).map(normalizePost).filter((post) => post && !ids.has(post.id));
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

  const onFavoriteChange = useCallback((id, favorited) => {
    setFavoriteIds((current) => {
      const next = new Set(current);
      if (favorited) next.add(String(id));
      else next.delete(String(id));
      return next;
    });
  }, []);

  return (
    <div className="page feed-page">
      <div className="container feed-container">
        <div className="feed-overview">
          <div><span className="feed-eyebrow">PENGSHAN CAMPUS · COMMUNITY</span><h1>校园广场</h1><p>发现校园新鲜事，分享今天的精彩。</p></div>
          <button type="button" className="btn btn-primary feed-create-button" onClick={() => navigate("/create")}>＋ 发布动态</button>
        </div>
        <div className="feed-highlights-control">
          <button type="button" className="feed-highlights-toggle" aria-expanded={showHighlights}
            onClick={() => setShowHighlights((value) => !value)}>
            <span className="feed-highlights-icon"><AppIcon name="Sparkles" size={18}/></span>
            <span className="feed-highlights-copy"><strong>校园精选</strong><small>公告、置顶内容与近期活动</small></span>
            <span className="feed-highlights-count">{announcements.length + pinned.length + activitiesWithImages.length}</span>
            <span className="feed-highlights-chevron">{showHighlights ? '收起' : '展开'}　{showHighlights ? '−' : '+'}</span>
          </button>
          {showHighlights && <div className="feed-highlights-content">
        {announcements.length > 0 && <div className="announcement-marquee announcement-visual" onClick={() => setAnnouncementPopup(announcements[announcementIndex])} role="button" tabIndex={0}>
          {announcements[announcementIndex]?.image && <img className="announcement-visual-image" src={announcements[announcementIndex].image} alt="" />}
          <div className="announcement-visual-shade" />
          <div className="announcement-visual-copy"><strong>校园公告</strong><span key={announcements[announcementIndex]?.id}>{announcements[announcementIndex]?.title}：{announcements[announcementIndex]?.content}</span></div>
        </div>}
        <PinnedCarousel posts={pinned} onOpen={(id) => navigate(`/post/${id}`)} />

        <section
          className={`activity-carousel ${activeActivity ? 'activity-slide' : 'brand-slide'}`}
          style={undefined}
          onClick={() => activeActivity && navigate(`/post/${activeActivity.id}`)}
          role={activeActivity ? 'button' : undefined}
          tabIndex={activeActivity ? 0 : undefined}
          onKeyDown={(event) => {
            if (activeActivity && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              navigate(`/post/${activeActivity.id}`);
            }
          }}
          aria-label={activeActivity ? '查看当前近期活动' : '鹏山校园墙首页'}
          onTouchStart={(event) => {
            const touch = event.touches[0];
            swipeStart.current = { x: touch.clientX, y: touch.clientY };
          }}
          onTouchEnd={(event) => {
            if (!swipeStart.current || carouselCount < 2) return;
            const touch = event.changedTouches[0];
            const dx = touch.clientX - swipeStart.current.x;
            const dy = touch.clientY - swipeStart.current.y;
            swipeStart.current = null;
            // 只处理明显的横向滑动，不影响页面上下滚动。
            if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.25) {
              setActivityIndex((current) => (current + (dx < 0 ? 1 : -1) + carouselCount) % carouselCount);
            }
          }}
        >
          {activeActivity && activityImage && <img className="activity-carousel-image" src={activityImage} alt={`${activeActivity.title || '校园活动'}活动图片`} loading="eager" />}
          <div className="activity-carousel-shade" />
          {activeActivity ? (
            <div className="activity-carousel-content" key={activeActivity.id}>
              <span className="activity-carousel-kicker"><AppIcon name="PartyPopper" size={15}/> 近期活动</span>
              <h2>{activeActivity.title || activeActivity.content?.split('\\n')[0]?.slice(0, 32) || '校园活动'}</h2>
              <p>{(activeActivity.content || '点击查看活动详情').slice(0, 100)}</p>
              <span className="activity-carousel-link">{activeActivity.activity_signup_required ? '活动报名 / 查看详情' : '查看活动详情'} <b>→</b></span>
            </div>
          ) : (
            <div className="brand-slide-content" key="pengshan-home">
              <div className="brand-slide-kicker">SHISHI PENGSHAN EXPERIMENTAL SCHOOL</div>
              <div className="brand-slide-title">鹏山校园墙</div>
              <div className="brand-slide-slogan">以青春之我，建青春之鹏山 · 今天，校园由你发声</div>
              <div className="brand-slide-chips">
                <span>志趣高远</span><span>精神豪迈</span><span>追求自由</span><span>超越自我</span>
              </div>
            </div>
          )}
          {carouselCount > 1 && (
            <div className="activity-carousel-indicators" aria-label={activeActivity ? `活动 ${activityIndex}，共 ${activitiesWithImages.length} 个` : '鹏山校园墙首页'}>
              {Array.from({ length: carouselCount }, (_, index) => (
                <i key={index} className={index === activityIndex ? 'active' : ''} />
              ))}
            </div>
          )}
        </section>
          </div>}
        </div>

        <div className="feed-tools">
          <div className="feed-mode-tabs" role="tablist" aria-label="动态范围">
            <button type="button" className={`feed-mode-tab ${feedMode === 'all' ? 'active' : ''}`} onClick={() => changeFeedMode('all')}><AppIcon name="Globe" size={15}/> 推荐</button>
            <button type="button" className={`feed-mode-tab ${feedMode === 'following' ? 'active' : ''}`} onClick={() => { if (!localStorage.getItem('token')) { navigate('/login'); return; } changeFeedMode('following'); }}><AppIcon name="Heart" size={15}/> 关注</button>
          </div>
          <div className={`feed-toolbar feed-transition ${feedMode === 'following' ? 'following-mode' : ''}`}>
            <div className="toolbar-scroll">
              <button className={`sort-tab ${sort === 'new' ? 'active' : ''}`} onClick={() => setSort('new')}><AppIcon name="Clock" size={14}/>最新</button>
              <button className={`sort-tab ${sort === 'hot' ? 'active' : ''}`} onClick={() => setSort('hot')}><AppIcon name="TrendingUp" size={14}/>最热</button>
              <span className="toolbar-divider" />
              <div className="cat-tab-track" ref={categoryTrackRef}>
                <span className={`cat-tab-indicator ${categoryIndicator.visible ? 'ready' : ''}`} style={{ width: categoryIndicator.width, transform: `translateX(${categoryIndicator.x}px)` }} aria-hidden="true" />
                <button className={`cat-tab ${category === 'all' ? 'active' : ''}`} onClick={() => setCategory('all')}><AppIcon name="LayoutGrid" size={15}/>全部</button>
                {categories.map((c) => (
                  <button key={c.name} className={`cat-tab ${category === c.name ? 'active' : ''}`} onClick={() => setCategory(c.name)}><AppIcon name={c.icon} size={15}/>{c.name}</button>
                ))}
              </div>
            </div>
          </div>


        </div>
        <div className="feed-layout-switch" role="group" aria-label="帖子排列方式">
          <span>帖子排列</span>
          <button type="button" className={feedLayoutMode === 'grid' ? 'active' : ''} aria-pressed={feedLayoutMode === 'grid'} onClick={() => changeFeedLayout('grid')}>▦ 双列列表</button>
          <button type="button" className={feedLayoutMode === 'single' ? 'active' : ''} aria-pressed={feedLayoutMode === 'single'} onClick={() => changeFeedLayout('single')}>☰ 单列展示</button>
        </div>
        <div className={`feed-list ${feedLayoutMode === 'grid' ? 'feed-grid-mode' : 'feed-single-mode'}`}>
          {loading && posts.length === 0 ? <FeedPostSkeleton /> :
            posts.length === 0 ? (
              <div className="empty"><div>{feedMode === 'following' ? '你关注的人还没有发布动态' : '还没有帖子，快来发第一条吧！'}</div></div>
            ) : posts.map((p) => <PostCard key={p.id} post={p} layoutMode={feedLayoutMode} onLikeChange={onLikeChange} favorited={favoriteIds.has(String(p.id))} onFavoriteChange={onFavoriteChange} />)
          }
          {loadingMore && posts.length > 0 && <div className="loading">加载更多...</div>}
          {!loading && !loadingMore && hasMore && posts.length > 0 && (
            <button className="btn btn-secondary btn-block" onClick={loadMore}>加载更多</button>
          )}
        </div>
        {announcementPopup && <Portal><div className="modal-overlay" onClick={closeAnnouncement}><div className="modal-card announcement-popup" role="dialog" aria-modal="true" aria-labelledby="announcement-popup-title" onClick={e=>e.stopPropagation()}><div className="modal-title" id="announcement-popup-title"><AppIcon name="Megaphone" size={18}/>{announcementPopup.title}</div>{announcementPopup.image && <img src={announcementPopup.image} alt="" style={{width:'100%',maxHeight:280,objectFit:'contain',borderRadius:12,margin:'10px 0'}}/>}<div className="modal-sub" style={{whiteSpace:'pre-wrap',textAlign:'left',maxHeight:'55vh',overflowY:'auto'}}>{announcementPopup.content}</div><button type="button" className="btn btn-primary btn-block" style={{marginTop:16}} onClick={closeAnnouncement}>我知道了</button></div></div></Portal>}
      </div>

    </div>
  );
}
