import { AppIcon } from '../components/IconPicker.jsx';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AppIcon } from '../components/IconPicker.jsx';
import { api } from '../api.js';
import PostCard from '../components/PostCard.jsx';
import { makeQueryKey, useCachedQuery } from '../queryCache.js';

const TABS = [
  { key: 'users', label: '用户' },
  { key: 'groups', label: '群聊' },
  { key: 'posts', label: '帖子' },
  { key: 'products', label: '表情包' },
  { key: 'all', label: '全部' },
];

export default function Search() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [input, setInput] = useState(params.get('q') || '');
  const [tab, setTab] = useState(() => params.get('scope') === 'posts' ? 'posts' : params.get('scope') === 'products' ? 'products' : params.get('scope') === 'users' ? 'users' : params.get('scope') === 'groups' ? 'groups' : 'all');
  const query = params.get('q') || '';
  const [users, setUsers] = useState([]);
  const [productDetail, setProductDetail] = useState(null);
  const [payPassword, setPayPassword] = useState('');
  const [buyingProduct, setBuyingProduct] = useState(false);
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
  const productQuery = useCachedQuery(makeQueryKey('sticker-market-search', { q: query }), () => api.searchStickerMarket(query), { enabled: !!query });
  const recommendedProductQuery = useCachedQuery('sticker-market:recommended-search', () => api.getStickerMarket());
  const hotQuery = useCachedQuery('posts:hot', () => api.getHotPosts());
  const results = postQuery.data?.posts || [];
  const groups = groupQuery.data || [];
  const products = productQuery.data || [];
  const recommendedProductsAll = recommendedProductQuery.data || [];
  const matchedProductIds = new Set(products.map((p) => String(p.id)));
  const otherRecommendedProducts = recommendedProductsAll.filter((p) => !matchedProductIds.has(String(p.id)));
  const relatedProducts = (otherRecommendedProducts.length ? otherRecommendedProducts : recommendedProductsAll).slice(0, 6);
  const hotPosts = hotQuery.data || [];

  useEffect(() => {
    if (!query) { setUsers([]); return; }
    api.searchUsers(query).then((list) => setUsers(list || [])).catch(() => setUsers([]));
  }, [query]);

  const submit = (e) => {
    e.preventDefault();
    const q = input.trim();
    if (q) setParams({ q, ...(params.get('scope') ? { scope: params.get('scope') } : {}) }); else setParams(params.get('scope') ? { scope: params.get('scope') } : {});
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
  const showProducts = tab === 'all' || tab === 'products';

  const openProduct = async (product) => {
    try {
      setProductDetail(await api.getStickerPack(product.id));
      setPayPassword('');
    } catch (error) { alert(error.message); }
  };
  const buyProduct = async () => {
    if (!productDetail) return;
    const pack = productDetail.pack;
    const needPay = !pack.owned && !pack.purchased && Number(pack.price) > 0;
    if (needPay && !/^\\d{6}$/.test(payPassword)) { alert('请输入 6 位数字支付密码'); return; }
    setBuyingProduct(true);
    try {
      await api.downloadStickerPack(pack.id, needPay ? payPassword : '');
      setProductDetail(await api.getStickerPack(pack.id));
      setPayPassword('');
      productQuery.reload();
      alert('商品已保存到我的表情包');
    } catch (error) { alert(error.message); }
    finally { setBuyingProduct(false); }
  };
  const allEmpty = users.length === 0 && groups.length === 0 && products.length === 0
    && !postQuery.loading && !groupQuery.loading && !productQuery.loading && results.length === 0;

  return (
    <div className="page search-page">
      <div className="container search-container">
        <header className="search-page-heading"><span className="page-eyebrow">EXPLORE · CAMPUS WALL</span><h1 className="page-title">搜索校园内容</h1><p>优先查找同学和群聊，也可以搜索帖子与表情包。</p></header>
        <form className="search-commandbar" onSubmit={submit}>
          <span className="search-command-icon" aria-hidden="true"><AppIcon name="Search" size={18}/></span>
          <input
            autoFocus
            placeholder="搜索帖子内容、用户、群聊..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button type="submit" className="search-command-submit">搜索</button>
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
              <div className="empty"><div className="empty-icon"><AppIcon name="Search" size={28}/></div><div>没有找到相关内容</div></div>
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
                          {g.avatar ? <img src={g.avatar} alt="" /> : <span><AppIcon name="Users" size={20}/></span>}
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

            {showProducts && (
              <section className="search-products-section" style={{ marginBottom: 16 }}>
                <div className="search-header"><span>相关表情包 · {products.length} 件</span></div>
                {productQuery.loading ? <div className="loading">搜索商品中...</div> : products.length ? (
                  <div className="search-product-grid">
                    {products.map((p) => (
                      <button type="button" key={p.id} className="search-product-card" onClick={() => openProduct(p)}>
                        <img src={p.cover_url} alt="" />
                        <span className="search-product-name">{p.name}</span>
                        <span className="search-product-meta">{p.item_count} 个表情 · {p.downloads || 0} 次保存</span>
                        <strong>{p.owned ? '我的表情包' : p.purchased ? '已购买' : Number(p.price) > 0 ? p.price + ' 鹏币' : '免费'}</strong>
                      </button>
                    ))}
                  </div>
                ) : <div className="empty">没有找到相关商品或表情包</div>}
              </section>
            )}

            {tab === 'all' && relatedProducts.length > 0 && (
              <section className="search-related-products" style={{ marginBottom: 18 }}>
                <div className="search-header"><span>为你推荐 · 相关商品</span><span className="search-related-caption">热门表情包</span></div>
                {recommendedProductQuery.loading ? <div className="loading">正在整理推荐商品...</div> : (
                  <div className="search-product-grid">
                    {relatedProducts.map((p) => (
                      <button type="button" key={`related-${p.id}`} className="search-product-card" onClick={() => openProduct(p)}>
                        <img src={p.cover_url || '/icon-192.png'} alt="" />
                        <span className="search-product-name">{p.name}</span>
                        <span className="search-product-meta">{p.item_count} 个表情 · {p.downloads || 0} 次保存</span>
                        <strong>{p.owned ? '我的表情包' : p.purchased ? '已购买' : Number(p.price) > 0 ? p.price + ' 鹏币' : '免费'}</strong>
                      </button>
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
                    <div className="empty"><div className="empty-icon"><AppIcon name="Search" size={28}/></div><div>没有找到相关帖子</div></div>
                  ) : results.map((p) => <PostCard key={p.id} post={p} />)
                }
              </section>
            )}

            {tab === 'users' && !users.length && (
              <div className="empty"><div className="empty-icon"><AppIcon name="Search" size={28}/></div><div>没有找到相关用户</div></div>
            )}
            {tab === 'groups' && !groupQuery.loading && !groups.length && (
              <div className="empty"><div className="empty-icon"><AppIcon name="Search" size={28}/></div><div>没有找到相关群聊</div></div>
            )}
          </>
        ) : (
          <div className="search-hint">输入关键词后按回车或点击搜索</div>
        )}

        {productDetail && (
          <div className="modal-overlay" onClick={() => setProductDetail(null)}>
            <div className="modal-card search-product-modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">{productDetail.pack.name}</div>
              <p className="muted">@{productDetail.pack.nickname || productDetail.pack.uid} · {productDetail.pack.item_count} 个表情 · 保存 {productDetail.pack.downloads || 0}</p>
              {productDetail.unlocked ? (
                <div className="sticker-grid search-product-stickers">
                  {productDetail.items.map((item) => <img key={item.id} src={item.url} alt="" />)}
                </div>
              ) : <p>该表情包售价 <strong>{Number(productDetail.pack.price) > 0 ? productDetail.pack.price + ' 鹏币' : '免费'}</strong>，保存后可在聊天和发帖时使用。</p>}
              {!productDetail.pack.owned && !productDetail.pack.purchased && Number(productDetail.pack.price) > 0 && (
                <input className="form-input" type="password" inputMode="numeric" maxLength={6} placeholder="6 位数字支付密码" value={payPassword} onChange={(e) => setPayPassword(e.target.value.replace(/\\D/g,''))} />
              )}
              <div className="search-product-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setProductDetail(null)}>关闭</button>
                {!productDetail.pack.owned && !productDetail.pack.purchased && <button type="button" className="btn btn-primary" disabled={buyingProduct} onClick={buyProduct}>{buyingProduct ? '处理中…' : Number(productDetail.pack.price) > 0 ? '购买并保存' : '免费保存'}</button>}
              </div>
            </div>
          </div>
        )}

        <section className="hot-section">
          <h3><AppIcon name="Flame" size={17}/> 热门帖子</h3>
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
                      {p.is_hot && <span className="status-badge status-approved"><AppIcon name="Flame" size={13}/> 热门</span>}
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
