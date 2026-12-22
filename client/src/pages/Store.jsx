import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';

export default function Store() {
  const navigate = useNavigate();
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [storeTab, setStoreTab] = useState('community');
  const visibleProducts = products.filter((p) => !keyword.trim() || String(p.name || '').toLowerCase().includes(keyword.trim().toLowerCase()) || String(p.nickname || p.uid || '').toLowerCase().includes(keyword.trim().toLowerCase()));

  const load = async () => {
    setLoading(true);
    setError('');
    try { setProducts(await api.getStickerMarket() || []); }
    catch (e) { setError(e.message || '商店暂时无法加载'); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const open = async (item) => {
    try { setDetail(await api.getStickerPack(item.id)); setPassword(''); }
    catch (e) { alert(e.message); }
  };
  const buy = async () => {
    if (!detail) return;
    const pack = detail.pack;
    const paid = !pack.owned && !pack.purchased && Number(pack.price) > 0;
    if (paid && !/^\\d{6}$/.test(password)) { alert('请输入6位数字支付密码'); return; }
    if (!localStorage.getItem('token')) { navigate('/login'); return; }
    setBusy(true);
    try {
      await api.downloadStickerPack(pack.id, paid ? password : '');
      setDetail(await api.getStickerPack(pack.id));
      setPassword('');
      await load();
      alert('已保存到我的表情包');
    } catch (e) { alert(e.message); }
    finally { setBusy(false); }
  };

  return <div className="page store-page"><div className="container search-container">
    <header className="search-page-heading"><span className="page-eyebrow">CAMPUS STORE</span><h1 className="page-title">表情包商店</h1><p>浏览同学上架的表情包，购买或免费保存到你的表情包库。</p></header>
    <div className="store-search"><span aria-hidden="true">⌕</span><input value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="搜索商品名称或投稿同学…" /><button type="button" onClick={() => setKeyword('')} aria-label="清空搜索">×</button></div>
    <div className="store-tabs"><button type="button" className={storeTab === 'community' ? 'active' : ''} onClick={() => setStoreTab('community')}>同学上传</button><button type="button" className={storeTab === 'official' ? 'active' : ''} onClick={() => setStoreTab('official')}>官方道具</button><button type="button" className="store-refresh" onClick={load}>↻</button></div>
    {storeTab === 'official' ? <div className="official-store-placeholder"><div className="empty-icon">🎁</div><strong>官方道具</strong><p>火花重燃卡（100币）和火花冻结卡（50币）需要先接通道具库存及火花状态系统，当前版本尚未实现购买和使用，暂不显示虚假的购买按钮。</p></div> : loading ? <div className="loading">正在加载商店…</div> : error ? <div className="empty"><div>{error}</div><button className="btn btn-primary" onClick={load}>重试</button></div> : visibleProducts.length ? (
      <div className="search-product-grid">{visibleProducts.map(p => <button type="button" key={p.id} className="search-product-card" onClick={() => open(p)}>
        <img src={p.cover_url || '/icon-192.png'} alt="" loading="lazy" />
        <span className="search-product-name">{p.name}</span>
        <span className="search-product-meta">{p.item_count || 0} 个表情 · {p.downloads || 0} 次保存</span>
        <strong>{p.owned ? '我的表情包' : p.purchased ? '已购买' : Number(p.price) > 0 ? p.price + ' 鹏币' : '免费'}</strong>
      </button>)}</div>
    ) : <div className="empty"><div className="empty-icon">🛍️</div><div>{keyword ? '没有找到匹配的用户商品' : '暂时还没有上架表情包'}</div></div>}
    {detail && <div className="modal-overlay" onClick={() => setDetail(null)}><div className="modal-card search-product-modal" onClick={e => e.stopPropagation()}>
      <div className="modal-title">{detail.pack.name}</div><p className="muted">@{detail.pack.nickname || detail.pack.uid} · {detail.pack.item_count} 个表情 · 保存 {detail.pack.downloads || 0}</p>
      {detail.unlocked ? <div className="sticker-grid search-product-stickers">{detail.items.map(item => <img key={item.id} src={item.url} alt="" />)}</div> : <p>售价 <strong>{Number(detail.pack.price) > 0 ? detail.pack.price + ' 鹏币' : '免费'}</strong>，保存后可在聊天和发帖时使用。</p>}
      {!detail.pack.owned && !detail.pack.purchased && Number(detail.pack.price) > 0 && <input className="form-input" type="password" inputMode="numeric" maxLength={6} placeholder="6位数字支付密码" value={password} onChange={e => setPassword(e.target.value.replace(/\\D/g,''))} />}
      <div className="search-product-actions"><button className="btn btn-secondary" onClick={() => setDetail(null)}>关闭</button>{!detail.pack.owned && !detail.pack.purchased && <button className="btn btn-primary" disabled={busy} onClick={buy}>{busy ? '处理中…' : Number(detail.pack.price) > 0 ? '购买并保存' : '免费保存'}</button>}</div>
    </div></div>}
  </div></div>;
}
