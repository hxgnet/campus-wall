import { AppIcon } from '../components/IconPicker.jsx';
import { api } from '../api.js';
import PostCard from '../components/PostCard.jsx';
import { makeQueryKey, useCachedQuery } from '../queryCache.js';

const PARAMS = { category: '活动', page: 1, pageSize: 50, sort: 'new' };

export default function Activities() {
  const query = useCachedQuery(makeQueryKey('posts', PARAMS), () => api.getPosts(PARAMS));
  const posts = query.data?.posts || [];

  const onLikeChange = (id, likes) => query.updateData((current) => ({
    ...current,
    posts: (current.posts || []).map((post) => post.id === id ? { ...post, likes } : post),
  }));

  return (
    <div className="page activities-page">
      <div className="container activities-container">
        <header className="section-page-heading"><span className="page-eyebrow">CAMPUS EVENTS</span><h1 className="page-title">校园活动</h1><p>浏览被归类为“活动”的校园帖子。</p></header>
        <div className="feed-list">
          {query.loading ? (
            <div className="loading">加载中...</div>
          ) : posts.length === 0 ? (
            <div className="empty"><div className="empty-icon"><AppIcon name="Inbox" size={28}/></div><div>暂无活动</div></div>
          ) : (
            posts.map((p) => <PostCard key={p.id} post={p} onLikeChange={onLikeChange} />)
          )}
        </div>
      </div>
    </div>
  );
}
