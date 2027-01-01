import { AppIcon } from '../components/IconPicker.jsx';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import IntimacyShop from '../components/IntimacyShop.jsx';
import AvatarMarket from '../components/AvatarMarket.jsx';

export default function Store() {
  const navigate = useNavigate();
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [storeTab, setStoreTab] = useState(['official','avatars'].includes(new URLSearchParams(window.location.search).get('tab')) ? new URLSearchParams(window.location.search).get('tab') : 'community');
  const [showCreatePack, setShowCreatePack] = useState(false);
  const [myStickers, setMyStickers] = useState([]);
  const [selectedStickerIds, setSelectedStickerIds] = useState([]);
  const [packName, setPackName] = useState('');
  const [packPrice, setPackPrice] = useState('0');
  const [submittingPack, setSubmittingPack] = useState(false);
  const [rightsAgreed, setRightsAgreed] = useState(false);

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
    if (paid && !/^\d{6}$/.test(password)) { alert('请输入6位数字支付密码'); return; }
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

  const openCreatePack = async () => {
    if (!localStorage.getItem('token')) { navigate('/login'); return; }
    try {
      const own = await api.getStickers();
      setMyStickers(own || []);
      setSelectedStickerIds([]);
      setPackName('');
      setPackPrice('0');
      setRightsAgreed(false);
      setShowCreatePack(true);
    } catch (e) { alert(e.message || '读取我的表情失败'); }
  };

  const submitCreatePack = async (e) => {
    e.preventDefault();
    const price = Number(packPrice);
    if (!selectedStickerIds.length) return alert('请至少选择一个自己创作的表情');
    if (selectedStickerIds.length > 12) return alert('一个系列最多选择12个表情');
    if (!packName.trim()) return alert('请填写商品名称');
    if (!rightsAgreed) return alert('请确认你拥有所选表情的创作权或使用授权');
    if (!Number.isInteger(price) || price < 0 || price > 10000) return alert('价格需为0-10000的整数');
    setSubmittingPack(true);
    try {
      await api.createStickerPack(packName.trim(), price, [], selectedStickerIds);
      setShowCreatePack(false);
      setSelectedStickerIds([]);
      await load();
      alert('商品已提交上架');
    } catch (e) { alert(e.message || '商品提交失败'); }
    finally { setSubmittingPack(false); }
  };

  return <div className="page store-page"><div className="container search-container">
    <header className="search-page-heading"><span className="page-eyebrow">CAMPUS STORE</span><h1 className="page-title">表情包商店</h1><p>浏览同学上架的表情包，购买或免费保存到你的表情包库。</p></header>
    <div className="store-tabs"><button type="button" className={storeTab === 'community' ? 'active' : ''} onClick={() => setStoreTab('community')}>表情商品</button><button type="button" className={storeTab === 'avatars' ? 'active' : ''} onClick={() => setStoreTab('avatars')}>头像商品</button><button type="button" className={storeTab === 'official' ? 'active' : ''} onClick={() => setStoreTab('official')}>官方道具</button>{storeTab === 'community' && <button type="button" className="btn btn-primary" onClick={openCreatePack}>＋ 上传商品</button>}<button type="button" className="store-refresh" onClick={load}>↻</button></div>
    {storeTab === 'official' ? <IntimacyShop /> : storeTab === 'avatars' ? <AvatarMarket /> : loading ? <div className="loading">正在加载商店…</div> : error ? <div className="empty"><div>{error}</div><button className="btn btn-primary" onClick={load}>重试</button></div> : products.length ? (
      <div className="search-product-grid">{products.map(p => <button type="button" key={p.id} className="search-product-card" onClick={() => open(p)}>
        <img src={p.cover_url || '/icon-192.png'} alt="" loading="lazy" />
        <span className="search-product-name">{p.name}</span>
        <span className="search-product-meta">{p.item_count || 0} 个表情 · {p.downloads || 0} 次保存</span>
        <strong>{p.owned ? '我的表情包' : p.purchased ? '已购买' : Number(p.price) > 0 ? p.price + ' 鹏币' : '免费'}</strong>
      </button>)}</div>
    ) : <div className="empty"><div className="empty-icon"><AppIcon name="ShoppingBag" size={24}/></div><div>暂时还没有上架表情包</div></div>}
    {showCreatePack && <div className="modal-overlay" onClick={() => setShowCreatePack(false)}><form className="modal-card" onSubmit={submitCreatePack} onClick={e => e.stopPropagation()}>
      <div className="modal-title">＋ 上传商品</div>
      <p className="muted">商品内容只能从你在站内画板创作的表情中选择，最多12个。</p>
      <input className="form-input" maxLength={20} placeholder="商品名称" value={packName} onChange={e => setPackName(e.target.value)} />
      <input className="form-input" type="number" min="0" max="10000" step="1" placeholder="价格（0为免费）" value={packPrice} onChange={e => setPackPrice(e.target.value)} style={{ marginTop: 8 }} />
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, fontSize: 12 }}><input type="checkbox" checked={rightsAgreed} onChange={e => setRightsAgreed(e.target.checked)} />我确认所选内容由我创作或已获得合法授权。</label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 8, maxHeight: 260, overflowY: 'auto', marginTop: 12 }}>
        {myStickers.map(st => <label key={st.id} style={{ border: selectedStickerIds.includes(st.id) ? '2px solid var(--accent)' : '1px solid var(--border)', borderRadius: 12, padding: 8, display: 'grid', gap: 5, justifyItems: 'center' }}>
          <img src={st.url} alt="" style={{ width: '100%', aspectRatio: '1', objectFit: 'contain' }} />
          <input type="checkbox" checked={selectedStickerIds.includes(st.id)} onChange={e => setSelectedStickerIds(old => e.target.checked ? (old.length < 12 ? [...old, st.id] : old) : old.filter(id => id !== st.id))} />
          <small>{st.name}</small>
        </label>)}
        {!myStickers.length && <p className="muted">你还没有创作表情，请先在聊天表情面板中使用画板创作。</p>}
      </div>
      <div className="search-product-actions" style={{ marginTop: 14 }}>
        <button type="button" className="btn btn-secondary" onClick={() => setShowCreatePack(false)}>取消</button>
        <button type="submit" className="btn btn-primary" disabled={submittingPack || !myStickers.length || !rightsAgreed}>{submittingPack ? '提交中…' : '发布商品'}</button>
      </div>
    </form></div>}
    {detail && <div className="modal-overlay" onClick={() => setDetail(null)}><div className="modal-card search-product-modal" onClick={e => e.stopPropagation()}>
      <div className="modal-title">{detail.pack.name}</div><p className="muted">@{detail.pack.nickname || detail.pack.uid} · {detail.pack.item_count} 个表情 · 保存 {detail.pack.downloads || 0}</p>
      {detail.owners?.length > 0 && <div className="sticker-owner-list"><strong>拥有者（{detail.owners.length}）</strong><div>{detail.owners.map(u => <span key={u.uid} style={{display:'inline-flex',alignItems:'center',gap:5,margin:'6px 8px 0 0'}}>{u.avatar && <img src={u.avatar} alt="" style={{width:22,height:22,borderRadius:'50%'}}/>}@{u.nickname || u.uid}</span>)}</div></div>}
      {detail.unlocked ? <div className="sticker-grid search-product-stickers">{detail.items.map(item => <img key={item.id} src={item.url} alt="" />)}</div> : <p>售价 <strong>{Number(detail.pack.price) > 0 ? detail.pack.price + ' 鹏币' : '免费'}</strong>，保存后可在聊天和发帖时使用。</p>}
      {!detail.pack.owned && !detail.pack.purchased && Number(detail.pack.price) > 0 && <input className="form-input" type="password" inputMode="numeric" maxLength={6} placeholder="6位数字支付密码" value={password} onChange={e => setPassword(e.target.value.replace(/\D/g,''))} />}
      <div className="search-product-actions"><button className="btn btn-secondary" onClick={() => setDetail(null)}>关闭</button>{!detail.pack.owned && !detail.pack.purchased && <button className="btn btn-primary" disabled={busy} onClick={buy}>{busy ? '处理中…' : Number(detail.pack.price) > 0 ? '购买并保存' : '免费保存'}</button>}</div>
    </div></div>}
  </div></div>;
}
