import { useEffect, useState } from 'react';
import { api } from '../api.js';

const money = (n) => `${Number(n || 0)} 币`;

export default function IntimacyShop() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [bondId, setBondId] = useState('');
  const [dialog, setDialog] = useState(null);
  const [password, setPassword] = useState('');
  const [relationName, setRelationName] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const next = await api.getIntimacyShop();
      setData(next);
      if (!bondId && next.bonds?.length) setBondId(String(next.bonds[0].bond_id));
    } catch (e) { alert(e.message || '亲密关系商店加载失败'); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const selected = data?.bonds?.find((b) => String(b.bond_id) === String(bondId));
  const quantity = (key) => Number(data?.inventory?.find((x) => x.item_key === key)?.quantity || 0);
  const run = async (fn, message) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); setDialog(null); setPassword(''); await load(); if (message) alert(message); }
    catch (e) { alert(e.message || '操作失败'); }
    finally { setBusy(false); }
  };
  const confirmPurchase = (item) => { setPassword(''); setDialog({ type: 'buy', item }); };
  const confirmGift = (gift) => { setPassword(''); setDialog({ type: 'gift', gift }); };
  const confirmRename = () => {
    if (!selected || !relationName.trim()) return alert('请输入新的关系名称');
    setPassword('');
    setDialog({ type: 'rename' });
  };
  const submitDialog = () => {
    if (!/^\d{6}$/.test(password)) return alert('请输入6位数字支付密码');
    if (dialog.type === 'buy') return run(() => api.buyIntimacyItem(dialog.item.key, password), '购买成功，已放入背包');
    if (dialog.type === 'gift') return run(() => api.sendIntimacyGift(bondId, dialog.gift.key, password), '礼物已送出，亲密度已增加');
    if (dialog.type === 'rename') return run(() => api.renameIntimacyBond(selected.bond_id, relationName.trim(), password), '关系名称修改成功，扣除20币');
  };
  const useItem = (key) => {
    if (!selected) return alert('请先选择一段亲密关系');
    if (!window.confirm(key === 'spark_revive' ? '确定使用火花重燃卡吗？' : '确定使用火花冻结卡吗？冻结时间为24小时。')) return;
    run(() => api.useIntimacyItem(key, selected.bond_id), '道具使用成功');
  };

  if (loading) return <div className="loading">正在加载亲密关系商店…</div>;
  if (!data) return <div className="empty">暂时无法加载，请刷新重试。</div>;

  return <div className="intimacy-shop" style={{ display: 'grid', gap: 16 }}>
    {data.bonds?.length ? <>
      <section className="detail-card">
        <h3 style={{ marginTop: 0 }}>💞 选择亲密好友</h3>
        <select className="form-input" value={bondId} onChange={(e) => { setBondId(e.target.value); setRelationName(''); }}>
          {data.bonds.map((b) => <option key={b.bond_id} value={b.bond_id}>{b.peer_nickname} · {b.relation_type}</option>)}
        </select>
        {selected && <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 12 }}>
          <span className="profile-tag">亲密度 {selected.intimacy_points || 0}</span>
          <span className="profile-tag">🔥 连续火花 {selected.streak_days || 0} 天</span>
          {selected.streak_lost_at && <span className="profile-tag" style={{ color: 'var(--danger)' }}>火花已中断</span>}
          {selected.freeze_until && new Date(selected.freeze_until).getTime() > Date.now() && <span className="profile-tag">❄️ 冻结中</span>}
        </div>}
      </section>
    </> : <div className="empty"><div className="empty-icon">💞</div><div>还没有已建立的亲密关系。先在好友页面与好友互相确认关系吧。</div></div>}

    <section className="detail-card">
      <h3 style={{ marginTop: 0 }}>🎒 道具背包</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 12 }}>
        {data.items.map((item) => <div key={item.key} style={{ border: '1px solid var(--line)', borderRadius: 14, padding: 14 }}>
          <div style={{ fontSize: 28 }}>{item.key === 'spark_revive' ? '🔥' : '❄️'}</div>
          <strong>{item.name}</strong><div className="post-time">库存：{quantity(item.key)} · {money(item.price)}</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" disabled={busy || !data.bonds?.length || quantity(item.key) < 1} onClick={() => useItem(item.key)}>使用</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => confirmPurchase(item)}>购买</button>
          </div>
        </div>)}
      </div>
      <p className="post-time" style={{ marginBottom: 0 }}>重燃卡仅可恢复14天内中断的火花，同一次中断不可重复重燃；冻结卡可保护火花24小时。</p>
    </section>

    <section className="detail-card">
      <h3 style={{ marginTop: 0 }}>🎁 赠送亲密好友礼物</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 10 }}>
        {data.gifts.map((gift) => <button key={gift.key} className="btn btn-secondary" disabled={busy || !selected} onClick={() => confirmGift(gift)} style={{ minHeight: 94, display: 'grid', gap: 4, justifyItems: 'center' }}>
          <span style={{ fontSize: 25 }}>{gift.emoji}</span><strong>{gift.name}</strong><span className="post-time">{gift.price}币 · 亲密度 +{gift.points}</span>
        </button>)}
      </div>
    </section>

    <section className="detail-card">
      <h3 style={{ marginTop: 0 }}>✍️ 修改亲密关系名称</h3>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input className="form-input" value={relationName} maxLength={24} onChange={(e) => setRelationName(e.target.value)} placeholder={selected ? `当前：${selected.relation_type}` : '请先选择好友'} disabled={!selected} style={{ flex: 1, minWidth: 160 }} />
        <button className="btn btn-primary" disabled={!selected || !relationName.trim() || busy} onClick={confirmRename}>修改 · 20币</button>
      </div>
      <p className="post-time">修改后双方主页同步更新，每次修改扣除20币。</p>
    </section>

    <section className="detail-card">
      <h3 style={{ marginTop: 0 }}>🧾 最近操作记录</h3>
      {data.history?.length ? data.history.map((log) => <div key={log.id} style={{ padding: '9px 0', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <span>{log.action === 'buy' ? '购买' : log.action === 'use' ? '使用' : log.action === 'rename' ? '修改名称' : log.action === 'gift' ? '赠送' : '收到礼物'} · {log.details || log.item_key}</span>
        <span className="post-time">{log.coins_delta ? `${log.coins_delta}币` : ''}{log.points_delta ? ` · 亲密度 +${log.points_delta}` : ''} · {log.created_at}</span>
      </div>) : <div className="post-time">暂无记录</div>}
    </section>

    {dialog && <div className="modal-overlay" onClick={() => setDialog(null)}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">{dialog.type === 'buy' ? `购买${dialog.item.name}` : dialog.type === 'gift' ? `赠送${dialog.gift.name}` : '修改关系名称'}</div>
        <p className="muted">{dialog.type === 'buy' ? `需要支付${dialog.item.price}币` : dialog.type === 'gift' ? `需要支付${dialog.gift.price}币，亲密度增加${dialog.gift.points}` : '需要支付20币，修改后双方同步显示'}</p>
        <input className="form-input" type="password" inputMode="numeric" maxLength={6} placeholder="6位数字支付密码" value={password} onChange={(e) => setPassword(e.target.value.replace(/\D/g, ''))} />
        <div className="search-product-actions" style={{ marginTop: 14 }}>
          <button className="btn btn-secondary" onClick={() => setDialog(null)}>取消</button>
          <button className="btn btn-primary" disabled={busy || !/^\d{6}$/.test(password)} onClick={submitDialog}>{busy ? '处理中…' : '确认支付'}</button>
        </div>
      </div>
    </div>}
  </div>;
}
