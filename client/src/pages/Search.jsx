import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import PostCard from '../components/PostCard.jsx';
import { makeQueryKey, useCachedQuery } from '../queryCache.js';

const TABS = [
  { key: 'all', label: '全部' },
  { key: 'posts', label: '帖子' },
  { key: 'users', label: '用户' },
  { key: 'groups', label: '群聊' },
];

export default function Search() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [input, setInput] = useState(params.get('q') || '');
  const [tab, setTab] = useState('all');
  const query = params.get('q') || '';
  const [users, setUsers] = useState([]);
  const searchParams = { q: query, page: 1, pageSize: 20, sort: 'new' };
  const postQuery = useCachedQuery(
    makeQueryKey('posts', searchParams),
    () => api.getPosts(searchParams),
    { enabled: !!query }
  );
  const groupQuery = useCachedQuery(
    makeQueryKey('groups-search', { q: query }),
    () => api.searchGroups(query),
    { enabled: !!query }
  );
  const hotQuery = useCachedQuery('posts:hot', () => api.getHotPosts());
  const results = postQuery.data?.posts || [];
  const groups = groupQuery.data || [];
  const hotPosts = hotQuery.data || [];

  useEffect(() => {
    if (!query) { setUsers([]); return; }
    api.searchUsers(query).then((list) => setUsers(list || [])).catch(() => setUsers([]));
  }, [query]);

  const submit = (e) => {
    e.preventDefault();
    const q = input.trim();
    if (q) setParams({ q }); else setParams({});
  };

  const enterGroup = async (group) => {
    try {
      if (group.is_member) { navigate(`/groups/${group.id}`); return; }
      const r = await api.joinGroup(group.id);
      if (r.pending) {
        alert('已提交加入申请，请等待群主审核');
        groupQuery.reload();
        return;
      }
      navigate(`/groups/${group.id}`);
    } catch (e) { alert(e.message); }
  };

  const showUsers = tab === 'all' || tab === 'users';
  const showGroups = tab === 'all' || tab === 'groups';
  const showPosts = tab === 'all' || tab === 'posts';
  const allEmpty = users.length === 0 && groups.length === 0
    && !postQuery.loading && !groupQuery.loading && results.length === 0;

  return (
    <div className="page search-page">
      <div className="container search-container">
        <header className="search-page-heading"><span className="page-eyebrow">EXPLORE · CAMPUS WALL</span><h1 className="page-title">搜索校园内容</h1><p>查找同学、群聊、帖子与热门动态。</p></header>
        <form className="search-bar" onSubmit={submit}>
          <input
            autoFocus
            placeholder="搜索帖子内容、用户、群聊..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">🔍</button>
        </form>

        {query ? (
          <>
            <div className="search-header" style={{ marginTop: 14 }}>
              <span>搜索 "{query}" 的结果</span>
              <button className="reply-link" onClick={() => { setInput(''); setParams({}); }}>清除</button>
            </div>

            <div className="cat-tabs" style={{ paddingTop: 0, marginBottom: 14 }}>
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`cat-tab ${tab === t.key ? 'active' : ''}`}
                  onClick={() => setTab(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {tab === 'all' && allEmpty && (
              <div className="empty"><div className="empty-icon">🔍</div><div>没有找到相关内容</div></div>
            )}

            {showUsers && users.length > 0 && (
              <section className="search-users-section" style={{ marginBottom: 16 }}>
                <div className="search-header"><span>相关用户 · {users.length} 位</span></div>
                <div className="search-user-list">
                  {users.map((u) => (
                    <div key={u.uid} className="search-user-row" onClick={() => navigate(`/profile/${u.uid}`)}>
                      <div className="search-user-avatar">
                        {u.avatar ? <img src={u.avatar} alt="" /> : <span>{(u.nickname || u.username || '?').slice(0, 1)}</span>}
                      </div>
                      <div className="search-user-main">
                        <div className="search-user-name">{u.nickname || u.username}</div>
                        <div className="search-user-meta">@{u.username} · UID {u.uid}</div>
                      </div>
                      <span className="search-user-go">查看主页 →</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {showGroups && (groupQuery.loading || groups.length > 0) && (
              <section className="search-groups-section" style={{ marginBottom: 16 }}>
                <div className="search-header"><span>相关群聊 · {groups.length} 个</span></div>
                {groupQuery.loading ? <div className="loading">搜索中...</div> : (
                  <div className="search-user-list">
                    {groups.map((g) => (
                      <div key={g.id} className="search-user-row" onClick={() => enterGroup(g)}>
                        <div className="search-user-avatar">
                          {g.avatar ? <img src={g.avatar} alt="" /> : <span>👥</span>}
                        </div>
                        <div className="search-user-main">
                          <div className="search-user-name">{g.name}</div>
                          <div className="search-user-meta">UID {g.uid} · {g.member_count} 位成员{g.join_approval ? ' · 需验证' : ''}</div>
                        </div>
                        {g.is_member ? (
                          <span className="search-user-go">进入 →</span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: '6px 12px', fontSize: 12 }}
                            disabled={g.join_pending}
                            onClick={(e) => { e.stopPropagation(); enterGroup(g); }}
                          >
                            {g.join_pending ? '审核中' : '加入'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {showPosts && (
              <section>
                <div className="search-header"><span>相关帖子 · {results.length} 条</span></div>
                {postQuery.loading ? <div className="loading">搜索中...</div> :
                  results.length === 0 ? (
                    <div className="empty"><div className="empty-icon">🔍</div><div>没有找到相关帖子</div></div>
                  ) : results.map((p) => <PostCard key={p.id} post={p} />)
                }
              </section>
            )}

            {tab === 'users' && !users.length && (
              <div className="empty"><div className="empty-icon">🔍</div><div>没有找到相关用户</div></div>
            )}
            {tab === 'groups' && !groupQuery.loading && !groups.length && (
              <div className="empty"><div className="empty-icon">🔍</div><div>没有找到相关群聊</div></div>
            )}
          </>
        ) : (
          <div className="search-hint">输入关键词后按回车或点击搜索</div>
        )}

        <section className="hot-section">
          <h3>🔥 热门帖子</h3>
          {hotPosts.length === 0 ? (
            <div className="search-hint">暂无热门帖子</div>
          ) : (
            <div className="hot-list">
              {hotPosts.map((p, i) => (
                <div key={p.id} className="hot-row" onClick={() => navigate(`/post/${p.id}`)}>
                  <span className={`hot-rank ${i < 3 ? 'top' : ''}`}>{i + 1}</span>
                  <div className="hot-main">
                    <div className="hot-content">{p.content}</div>
                    <div className="hot-meta">
                      <span className={`post-cat cat-${p.category}`}>{p.category}</span>
                      {p.is_hot && <span className="status-badge status-approved">🔥 热门</span>}
                      <span>{p.likes || 0} 赞</span>
                      <span>{p.created_at}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
