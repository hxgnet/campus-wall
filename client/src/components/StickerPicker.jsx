import { AppIcon } from './IconPicker.jsx';
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Portal from './Portal.jsx';
import AgreementModal from './AgreementModal.jsx';
import { appConfirm } from './AppDialog.jsx';
import StickerCanvas from './StickerCanvas.jsx';
// Sticker creation is canvas-only; local image import is intentionally disabled.

const priceText = (p) => (Number(p) > 0 ? `${p} 鹏币` : '免费');
const fmtCode = (id) => `#${String(id).padStart(6, '0')}`;
const statusText = { pending: '待审核', approved: '已上架', rejected: '已拒绝' };

// 表情包选择器：我的表情包 + 表情包库（按编号保存、投稿定价、投稿后立即上架）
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
  const [codeInput, setCodeInput] = useState('');
  const [payPwd, setPayPwd] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [showCanvas, setShowCanvas] = useState(false);
  const [packName, setPackName] = useState('');
  const [packPrice, setPackPrice] = useState('0');
  const [selectedIds, setSelectedIds] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [rightsAgreed, setRightsAgreed] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);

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

  const addGif = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const up = await api.uploadMedia([file]);
      const item = up.files?.[0];
      if (!item) throw new Error('上传失败');
      const suggestedName = file.name.replace(/\.[^.]+$/, '').slice(0, 30);
      const stickerName = window.prompt('请给这张表情包命名', suggestedName);
      if (stickerName == null) return;
      if (!stickerName.trim()) throw new Error('表情包名称不能为空');
      await api.addSticker(item.url, stickerName.trim());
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
    if (!(await appConfirm('确定删除这个投稿吗？'))) return;
    try {
      await api.deleteStickerPack(id);
      await loadMine();
    } catch (e) { alert(e.message); }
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

  // 按编号保存：若编号属于他人付费且未购买，直接打开该表情包购买页
  const saveByCode = async (code) => {
    const r = await api.saveStickerByCode(code);
    if (r.needPurchase) {
      const d = await api.getStickerPack(r.packId);
      setPackDetail(d);
      alert(`该编号属于付费表情包《${r.pack.name}》，请先购买后再保存`);
      return false;
    }
    await loadMine();
    return true;
  };

  const submitCode = async (e) => {
    e.preventDefault();
    const code = Number(String(codeInput).replace(/[^0-9]/g, ''));
    if (!code) { alert('请输入正确的表情包编号'); return; }
    try {
      const ok = await saveByCode(code);
      if (ok) { alert('已保存到我的表情包'); setCodeInput(''); }
    } catch (err) { alert(err.message); }
  };

  // 解锁 / 保存整个表情包到我的表情包
  const unlock = async () => {
    if (!packDetail) return;
    const needPay = !packDetail.pack.owned && !packDetail.pack.purchased && Number(packDetail.pack.price) > 0;
    if (needPay && !/^\d{6}$/.test(payPwd)) {
      alert('请输入 6 位数字支付密码（可在「我的 → 钱包」设置）');
      return;
    }
    setBuying(true);
    try {
      const r = await api.downloadStickerPack(packDetail.pack.id, needPay ? payPwd : '');
      alert(`已保存到「我的表情包」${r.added} 个${r.coins != null ? `，当前余额 ${r.coins} 鹏币` : ''}`);
      setPayPwd('');
      await Promise.all([loadMine(), loadMarket()]);
      await openPack(packDetail.pack.id);
    } catch (e) {
      alert(e.message);
    } finally {
      setBuying(false);
    }
  };

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : (prev.length >= 12 ? prev : [...prev, id]);
      if (next.length === 1) {
        const item = stickers.find((sticker) => sticker.id === next[0]);
        setPackName(item?.name || '');
      } else if (next.length > 1 && prev.length <= 1) {
        setPackName('');
      }
      return next;
    });
  };

  const closeUpload = () => {
    setShowUpload(false);
    setPackName('');
    setPackPrice('0');
    setSelectedIds([]);
    setRightsAgreed(false);
  };

  const submitPack = async (e) => {
    e.preventDefault();
    const singleSticker = selectedIds.length === 1 ? stickers.find((s) => s.id === selectedIds[0]) : null;
    const name = selectedIds.length === 1 ? (singleSticker?.name || '').trim() : packName.trim();
    const price = Number(packPrice);
    if (!name) { alert('请填写表情包名称'); return; }
    if (selectedIds.length === 0) { alert('请从「我的表情包」中选择要投稿的表情'); return; }
    if (!rightsAgreed) { alert('请先确认你拥有这些表情的版权或授权，并同意《用户协议与免责声明》'); return; }
    if (!Number.isInteger(price) || price < 0 || price > 10000) { alert('价格需为 0-10000 的整数'); return; }
    setSubmitting(true);
    try {
      const r = await api.createStickerPack(name, price, [], selectedIds);
      alert(r.message || '投稿成功，已立即上架');
      closeUpload();
      await loadMine();
      setTab('mine');
    } catch (err) {
      alert(err.message);
    } finally {
      setSubmitting(false);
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
                {s.pack_item_id != null && <span className="sticker-code">{fmtCode(s.pack_item_id)}</span>}
                <button type="button" className="sticker-del" onClick={() => remove(s.id)}>×</button>
              </div>
            ))}
            {stickers.length === 0 && <div className="sticker-empty">还没有表情包，先添加 GIF，或去表情包库按编号保存</div>}
          </div>
          <button type="button" className="btn btn-secondary btn-block sticker-add" onClick={() => setShowCanvas(true)}>
            ＋ 创作表情包（画板绘制）
          </button>

          <div className="sticker-sub-title">我的投稿</div>
          {minePacks.length === 0 ? (
            <div className="sticker-empty">还没有投稿，去「表情包库」用已有表情投稿可赚鹏币</div>
          ) : minePacks.map((p) => (
            <div key={p.id} className="sticker-mine-row">
              {p.cover_url && <img src={p.cover_url} alt="" />}
              <div className="sticker-mine-main">
                <strong>{p.name}</strong>
                <small>{p.item_count} 个 · {priceText(p.price)} · {statusText[p.status] || p.status} · 保存 {p.downloads}</small>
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
          <form className="sticker-code-form" onSubmit={submitCode}>
            <input
              className="form-input"
              placeholder="输入表情包编号保存，如 000123"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              inputMode="numeric"
            />
            <button type="submit" className="btn btn-primary">保存</button>
          </form>
          {loading ? <div className="sticker-empty">加载中...</div> : (
            <div className="sticker-pack-grid">
              {market.map((p) => (
                <button type="button" key={p.id} className="sticker-pack-card" onClick={() => openPack(p.id)}>
                  <img src={p.cover_url} alt="" />
                  <span className="sticker-pack-name">{p.name}</span>
                  <span className={`sticker-pack-price ${Number(p.price) > 0 ? 'paid' : ''}`}>
                    {p.owned ? '我的' : p.purchased ? '已购买' : priceText(p.price)}
                  </span>
                  <span className="sticker-pack-meta">{p.item_count} 个 · 保存 {p.downloads}</span>
                </button>
              ))}
              {market.length === 0 && <div className="sticker-empty">表情包库还是空的，来投第一份吧</div>}
            </div>
          )}
          <button type="button" className="btn btn-secondary btn-block sticker-add" onClick={() => setShowUpload(true)}>
            ＋ 投稿表情包系列（可设置价格，提交后立即上架）
          </button>
        </>
      )}

      {packDetail && (
        <Portal>
          <div className="modal-overlay" onClick={() => { setPackDetail(null); setPayPwd(''); }}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">{packDetail.pack.name}</div>
              <p className="anon-hint" style={{ margin: '6px 0 10px' }}>
                @{packDetail.pack.nickname || packDetail.pack.uid} · {packDetail.pack.item_count} 个 · 保存 {packDetail.pack.downloads}
              </p>
              {packDetail.owners?.length > 0 && <div className="sticker-owner-list"><strong>已拥有该表情包的用户（{packDetail.owners.length}）</strong><div>{packDetail.owners.map((u) => <span key={u.uid} style={{display:'inline-flex',alignItems:'center',gap:5,margin:'6px 8px 0 0'}}>{u.avatar && <img src={u.avatar} alt="" style={{width:22,height:22,borderRadius:'50%'}}/>}@{u.nickname || u.uid}</span>)}</div></div>}
                            {packDetail.unlocked ? (
                <div className="sticker-grid" style={{ maxHeight: 260, overflowY: 'auto' }}>
                  {packDetail.items.map((it) => (
                    <div key={it.id} className="sticker-item">
                      <img src={it.url} alt="" onClick={() => onPick(it.url)} />
                      <span className="sticker-code">{fmtCode(it.id)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="sticker-locked">
                  <div style={{ fontSize: 38 }}><AppIcon name="Lock" size={34}/></div>
                  <p>该表情包售价 <strong>{priceText(packDetail.pack.price)}</strong>，购买后自动保存到「我的表情包」。</p>
                </div>
              )}
              {!packDetail.pack.owned && !packDetail.pack.purchased && Number(packDetail.pack.price) > 0 && (
                <div className="form-group" style={{ marginTop: 10 }}>
                  <label className="form-label">支付密码</label>
                  <input
                    className="form-input"
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={payPwd}
                    onChange={(e) => setPayPwd(e.target.value.replace(/\D/g, ''))}
                    placeholder="6 位数字，可在钱包设置"
                  />
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 14, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-secondary" onClick={() => { setPackDetail(null); setPayPwd(''); }}>关闭</button>
                {!packDetail.pack.owned && !packDetail.pack.purchased && (
                  <button type="button" className="btn btn-primary" onClick={unlock} disabled={buying || packLoading}>
                    {buying ? '处理中...' : Number(packDetail.pack.price) > 0 ? <><AppIcon name="Coins" size={16}/> {packDetail.pack.price} 购买并保存</> : '免费保存到我的表情包'}
                  </button>
                )}
                {packDetail.unlocked && (packDetail.pack.owned || packDetail.pack.purchased) && (
                  <span className="anon-hint" style={{ alignSelf: 'center' }}>已购买，可逐个保存或直接使用</span>
                )}
              </div>
            </div>
          </div>
        </Portal>
      )}

      {showCanvas && <StickerCanvas onClose={() => setShowCanvas(false)} onSaved={loadMine} />}

      {showUpload && (
        <Portal>
          <div className="modal-overlay" onClick={closeUpload}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">投稿表情包</div>
              <form onSubmit={submitPack}>
                <div className="form-group">
                  <label className="form-label">{selectedIds.length === 1 ? '商品名称（自动使用该表情原名）' : '表情包系列名称'}</label>
                  {selectedIds.length === 1 ? (
                    <div className="form-input" style={{ opacity: 0.8 }}>{stickers.find((s) => s.id === selectedIds[0])?.name || '未命名表情'}</div>
                  ) : (
                    <input className="form-input" maxLength={20} value={packName} onChange={(e) => setPackName(e.target.value)} placeholder="例如：鹏山日常系列" />
                  )}
                </div>
                <div className="form-group">
                  <label className="form-label">保存价格（鹏币，0 为免费）</label>
                  <input className="form-input" type="number" min={0} max={10000} value={packPrice} onChange={(e) => setPackPrice(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">从「我的表情包」中选择（最多 12 个，已选 {selectedIds.length}）</label>
                  {stickers.length === 0 ? (
                    <p className="anon-hint">你还没有添加表情包，请先到「我的」添加 GIF。</p>
                  ) : (
                    <div className="sticker-grid" style={{ maxHeight: 220, overflowY: 'auto' }}>
                      {stickers.map((s) => (
                        <div
                          key={s.id}
                          className={`sticker-item selectable ${selectedIds.includes(s.id) ? 'selected' : ''}`}
                          onClick={() => toggleSelect(s.id)}
                        >
                          <img src={s.url} alt="" />
                          {selectedIds.includes(s.id) && <span className="sticker-check">✓</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <p className="anon-hint">投稿后立即上架；选择一张时使用原表情名称，选择多张时使用你填写的系列名称。被其他用户购买可获得所设价格扣除平台手续费后的鹏币。</p>
                <label className="anon-toggle" style={{ alignItems: 'flex-start', marginTop: 8 }}>
                  <input type="checkbox" checked={rightsAgreed} onChange={(e) => setRightsAgreed(e.target.checked)} style={{ marginTop: 3 }} />
                  <span style={{ fontSize: 12, lineHeight: 1.6 }}>
                    我确认拥有这些表情的版权或合法授权，内容不侵权、不违规，并已阅读同意
                    <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议与免责声明》</button>
                  </span>
                </label>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                  <button type="button" className="btn btn-secondary" onClick={closeUpload} disabled={submitting}>取消</button>
                  <button type="submit" className="btn btn-primary" disabled={submitting || !rightsAgreed}>
                    {submitting ? '上架中...' : '立即上架'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </Portal>
      )}
      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />
    </div>
  );
}
