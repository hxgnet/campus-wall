import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Portal from './Portal.jsx';

const priceText = (p) => (Number(p) > 0 ? `${p} 鹏币` : '免费');
const statusText = { pending: '待审核', approved: '已上架', rejected: '已拒绝' };

// 表情包选择器：我的表情包 + 表情包库（用户投稿、定价、管理员审核后上架）
export default function StickerPicker({ onPick, onClose }) {
  const [tab, setTab] = useState('mine');
  const [stickers, setStickers] = useState([]);
  const [market, setMarket] = useState([]);
  const [minePacks, setMinePacks] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [packDetail, setPackDetail] = useState(null);
  const [packLoading, setPackLoading] = useState(false);
  const [buying, setBuying] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [packName, setPackName] = useState('');
  const [packPrice, setPackPrice] = useState('0');
  const [packFiles, setPackFiles] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const previewsRef = useRef([]);

  const loadMine = async () => {
    const [own, packs] = await Promise.all([api.getStickers(), api.getMyStickerPacks()]);
    setStickers(own);
    setMinePacks(packs);
  };

  const loadMarket = async () => {
    setLoading(true);
    try { setMarket(await api.getStickerMarket()); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    loadMine().catch((e) => setError(e.message));
    loadMarket();
  }, []);

  useEffect(() => () => {
    previewsRef.current.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const addGif = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const up = await api.uploadMedia([file]);
      const item = up.files?.[0];
      if (!item) throw new Error('上传失败');
      await api.addSticker(item.url, file.name.replace(/\.[^.]+$/, ''));
      await loadMine();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const remove = async (id) => {
    await api.deleteSticker(id).catch(() => {});
    loadMine();
  };

  const removePack = async (id) => {
    if (!confirm('确定删除这个投稿吗？')) return;
    try {
      await api.deleteStickerPack(id);
      await loadMine();
    } catch (e) { alert(e.message); }
  };

  const pickFiles = (e) => {
    const incoming = Array.from(e.target.files || []);
    e.target.value = '';
    if (!incoming.length) return;
    // 追加而不是覆盖：部分 WebView 一次只能选一张，需要多次选择累积
    const merged = [...packFiles];
    const previews = [...previewsRef.current];
    for (const f of incoming) {
      if (merged.length >= 12) break;
      const dup = merged.some((m) => m.name === f.name && m.size === f.size && m.lastModified === f.lastModified);
      if (dup) continue;
      merged.push(f);
      previews.push(URL.createObjectURL(f));
    }
    previewsRef.current = previews;
    setPackFiles(merged);
  };

  const removeFile = (index) => {
    const url = previewsRef.current[index];
    if (url) URL.revokeObjectURL(url);
    previewsRef.current = previewsRef.current.filter((_, i) => i !== index);
    setPackFiles(packFiles.filter((_, i) => i !== index));
  };

  const closeUpload = () => {
    setShowUpload(false);
    setPackName('');
    setPackPrice('0');
    setPackFiles([]);
    previewsRef.current.forEach((u) => URL.revokeObjectURL(u));
    previewsRef.current = [];
  };

  const submitPack = async (e) => {
    e.preventDefault();
    const name = packName.trim();
    const price = Number(packPrice);
    if (!name) { alert('请填写表情包名称'); return; }
    if (!packFiles.length) { alert('请选择至少 1 张表情包图片'); return; }
    if (!Number.isInteger(price) || price < 0 || price > 10000) { alert('价格需为 0-10000 的整数'); return; }
    setSubmitting(true);
    try {
      const up = await api.uploadMedia(packFiles);
      const urls = (up.files || []).map((f) => f.url);
      if (!urls.length) throw new Error('图片上传失败');
      const r = await api.createStickerPack(name, price, urls);
      alert(r.message || '已提交，等待管理员审核');
      closeUpload();
      await loadMine();
      setTab('mine');
    } catch (err) {
      alert(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const openPack = async (id) => {
    setPackLoading(true);
    try {
      setPackDetail(await api.getStickerPack(id));
    } catch (e) {
      alert(e.message);
    } finally {
      setPackLoading(false);
    }
  };

  const unlock = async () => {
    if (!packDetail) return;
    setBuying(true);
    try {
      const r = await api.downloadStickerPack(packDetail.pack.id);
      alert(`已加入「我的表情包」${r.added} 张${r.coins != null ? `，当前余额 ${r.coins} 鹏币` : ''}`);
      await Promise.all([loadMine(), loadMarket()]);
      await openPack(packDetail.pack.id);
    } catch (e) {
      alert(e.message);
    } finally {
      setBuying(false);
    }
  };

  return (
    <div className="sticker-panel" onClick={(e) => e.stopPropagation()}>
      <div className="sticker-head">
        <div className="sticker-tabs">
          <button type="button" className={`sticker-tab ${tab === 'mine' ? 'active' : ''}`} onClick={() => setTab('mine')}>我的</button>
          <button type="button" className={`sticker-tab ${tab === 'market' ? 'active' : ''}`} onClick={() => setTab('market')}>表情包库</button>
        </div>
        <button type="button" className="btn-text" onClick={onClose}>关闭</button>
      </div>

      {error && <div className="form-error">{error}</div>}

      {tab === 'mine' ? (
        <>
          <div className="sticker-grid">
            {stickers.map((s) => (
              <div key={s.id} className="sticker-item">
                <img src={s.url} alt={s.name} onClick={() => onPick(s.url)} />
                <button type="button" className="sticker-del" onClick={() => remove(s.id)}>×</button>
              </div>
            ))}
            {stickers.length === 0 && <div className="sticker-empty">还没有表情包，上传一个 GIF，或去表情包库下载</div>}
          </div>
          <label className="btn btn-secondary btn-block sticker-add">
            {uploading ? '上传中...' : '＋ 添加 GIF 表情包'}
            <input type="file" accept="image/gif,image/*" hidden onChange={addGif} disabled={uploading} />
          </label>

          <div className="sticker-sub-title">我的投稿</div>
          {minePacks.length === 0 ? (
            <div className="sticker-empty">还没有投稿，去「表情包库」投稿可赚鹏币</div>
          ) : minePacks.map((p) => (
            <div key={p.id} className="sticker-mine-row">
              {p.cover_url && <img src={p.cover_url} alt="" />}
              <div className="sticker-mine-main">
                <strong>{p.name}</strong>
                <small>{p.item_count} 张 · {priceText(p.price)} · {statusText[p.status] || p.status} · ⬇️ {p.downloads}</small>
                {p.review_note && <small style={{ color: 'var(--danger)' }}>理由：{p.review_note}</small>}
              </div>
              {p.status !== 'approved' && (
                <button type="button" className="btn-text" style={{ color: 'var(--danger)' }} onClick={() => removePack(p.id)}>删除</button>
              )}
            </div>
          ))}
        </>
      ) : (
        <>
          {loading ? <div className="sticker-empty">加载中...</div> : (
            <div className="sticker-pack-grid">
              {market.map((p) => (
                <button type="button" key={p.id} className="sticker-pack-card" onClick={() => openPack(p.id)}>
                  <img src={p.cover_url} alt="" />
                  <span className="sticker-pack-name">{p.name}</span>
                  <span className={`sticker-pack-price ${Number(p.price) > 0 ? 'paid' : ''}`}>
                    {p.owned ? '我的' : p.purchased ? '已下载' : priceText(p.price)}
                  </span>
                  <span className="sticker-pack-meta">{p.item_count} 张 · ⬇️ {p.downloads}</span>
                </button>
              ))}
              {market.length === 0 && <div className="sticker-empty">表情包库还是空的，来投第一份吧</div>}
            </div>
          )}
          <button type="button" className="btn btn-secondary btn-block sticker-add" onClick={() => setShowUpload(true)}>
            ＋ 投稿到表情包库（可定价，管理员审核后上架）
          </button>
        </>
      )}

      {packDetail && (
        <Portal>
          <div className="modal-overlay" onClick={() => setPackDetail(null)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">{packDetail.pack.name}</div>
              <p className="anon-hint" style={{ margin: '6px 0 10px' }}>
                @{packDetail.pack.nickname || packDetail.pack.uid} · {packDetail.pack.item_count} 张 · ⬇️ {packDetail.pack.downloads}
              </p>
              {packDetail.unlocked ? (
                <div className="sticker-grid" style={{ maxHeight: 260, overflowY: 'auto' }}>
                  {packDetail.items.map((it) => (
                    <div key={it.id} className="sticker-item">
                      <img src={it.url} alt="" onClick={() => onPick(it.url)} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="sticker-locked">
                  <div style={{ fontSize: 38 }}>🔒</div>
                  <p>该表情包售价 <strong>{priceText(packDetail.pack.price)}</strong>，解锁后自动加入「我的表情包」。</p>
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 14, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setPackDetail(null)}>关闭</button>
                {!packDetail.pack.owned && !packDetail.pack.purchased && (
                  <button type="button" className="btn btn-primary" onClick={unlock} disabled={buying || packLoading}>
                    {buying ? '处理中...' : Number(packDetail.pack.price) > 0 ? `🪙 ${packDetail.pack.price} 解锁并下载` : '免费下载到我的表情包'}
                  </button>
                )}
                {packDetail.unlocked && (packDetail.pack.owned || packDetail.pack.purchased) && (
                  <span className="anon-hint" style={{ alignSelf: 'center' }}>已在你的表情包库中</span>
                )}
              </div>
            </div>
          </div>
        </Portal>
      )}

      {showUpload && (
        <Portal>
          <div className="modal-overlay" onClick={closeUpload}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">投稿表情包</div>
              <form onSubmit={submitPack}>
                <div className="form-group">
                  <label className="form-label">名称</label>
                  <input className="form-input" maxLength={20} value={packName} onChange={(e) => setPackName(e.target.value)} placeholder="例如：鹏山日常" />
                </div>
                <div className="form-group">
                  <label className="form-label">下载价格（鹏币，0 为免费）</label>
                  <input className="form-input" type="number" min={0} max={10000} value={packPrice} onChange={(e) => setPackPrice(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">表情包图片（最多 12 张，建议 GIF）</label>
                  <label className="btn btn-secondary btn-block" style={{ cursor: 'pointer' }}>
                    {packFiles.length >= 12 ? '已达到 12 张上限' : `添加图片（已选 ${packFiles.length}/12，可多次选择）`}
                    <input type="file" accept="image/gif,image/*" multiple hidden onChange={pickFiles} disabled={packFiles.length >= 12} />
                  </label>
                  {packFiles.length > 0 && (
                    <div className="sticker-grid" style={{ marginTop: 8 }}>
                      {packFiles.map((f, i) => (
                        <div key={`${f.name}-${f.size}-${i}`} className="sticker-item">
                          <img src={previewsRef.current[i]} alt="" />
                          <button type="button" className="sticker-del" onClick={() => removeFile(i)}>×</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <p className="anon-hint">投稿后需管理员审核，通过后才会出现在表情包库；被其他用户下载可获得所设价格的鹏币。</p>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                  <button type="button" className="btn btn-secondary" onClick={closeUpload} disabled={submitting}>取消</button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    {submitting ? '提交中...' : '提交审核'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
}
