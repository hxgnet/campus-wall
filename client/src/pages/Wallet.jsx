import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import Portal from '../components/Portal.jsx';

const TYPE_LABEL = {
  admin_grant: '超管发放',
  admin_deduct: '超管收回',
  reclaim: '系统回收',
  transfer_in: '转账收入',
  transfer_out: '转账支出',
};

export default function Wallet() {
  const navigate = useNavigate();
  const [data, setData] = useState({ coins: 0, logs: [], sent: [], received: [] });
  // 支付密码
  const [paySet, setPaySet] = useState(null);
  const [showPay, setShowPay] = useState(false);
  const [payOld, setPayOld] = useState('');
  const [payNew, setPayNew] = useState('');
  const [payConfirm, setPayConfirm] = useState('');
  const [payBusy, setPayBusy] = useState(false);

  useEffect(() => {
    api.getPayPasswordStatus().then((r) => setPaySet(!!r.set)).catch(() => setPaySet(false));
  }, []);

  const submitPay = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(payNew)) { alert('支付密码需为 6 位数字'); return; }
    if (payNew !== payConfirm) { alert('两次输入的支付密码不一致'); return; }
    setPayBusy(true);
    try {
      await api.setPayPassword(payNew, paySet ? payOld : '');
      setPaySet(true);
      setShowPay(false);
      setPayOld('');
      setPayNew('');
      setPayConfirm('');
      alert(paySet ? '支付密码已修改' : '支付密码已设置');
    } catch (err) {
      alert(err.message);
    } finally {
      setPayBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    // 接口冷启动可能较慢，超时后先展示空钱包，避免页面一直停在加载中
    const timer = setTimeout(() => {
      if (alive) setData((d) => d || { coins: 0, logs: [], sent: [], received: [] });
    }, 12000);
    api.getCoins()
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setData({ coins: 0, logs: [], sent: [], received: [] }); })
      .finally(() => clearTimeout(timer));
    return () => { alive = false; clearTimeout(timer); };
  }, []);

  let history = data.logs || [];
  if (!history.length) {
    history = [
      ...(data.sent || []).map((t) => ({
        id: `s-${t.id}`, delta: -t.amount, type: 'transfer_out', reason: t.note,
        peer_nickname: t.peer_nickname, created_at: t.created_at,
      })),
      ...(data.received || []).map((t) => ({
        id: `r-${t.id}`, delta: t.amount, type: 'transfer_in', reason: t.note,
        peer_nickname: t.peer_nickname, created_at: t.created_at,
      })),
    ].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }

  return (
    <div className="page">
      <div className="container">
        <div className="wallet-hero">
          <div className="wallet-label">我的鹏币</div>
          <div className="wallet-amount">🪙 {data.coins ?? 0}</div>
          <div className="wallet-sub">鹏币由超级管理员发放，可用于群聊红包、同学转账与购买表情包</div>
        </div>

        <div className="wallet-pay-card">
          <div>
            <strong>支付密码</strong>
            <div className="wallet-pay-status">
              {paySet == null ? '检测中...' : paySet ? '已设置 · 转账 / 红包 / 购买时校验' : '未设置 · 支出前请先设置 6 位数字密码'}
            </div>
          </div>
          <button className="btn btn-secondary" onClick={() => setShowPay(true)} disabled={paySet == null}>
            {paySet ? '修改' : '设置'}
          </button>
        </div>

        <h2 className="section-title">资金记录</h2>
        {history.length === 0 && <div className="empty">暂无资金记录</div>}
        <div className="wallet-list">
          {history.map((h) => (
            <div className="wallet-row" key={h.id}>
              <div className="wallet-row-main">
                <div className="wallet-row-title">
                  {TYPE_LABEL[h.type] || h.type}
                  {h.peer_nickname ? ` · ${h.peer_nickname}` : ''}
                </div>
                <div className="wallet-row-sub">
                  {h.reason || '无备注'}
                  {h.admin_name ? ` · 操作人 ${h.admin_name}` : ''}
                </div>
                <div className="wallet-row-time">{h.created_at}</div>
              </div>
              <div className={`wallet-row-delta ${h.delta > 0 ? 'plus' : 'minus'}`}>
                {h.delta > 0 ? '+' : ''}{h.delta}
                <div className="wallet-row-balance">余额 {h.balance_after ?? '-'}</div>
              </div>
            </div>
          ))}
        </div>

        <button className="btn btn-secondary" style={{ marginTop: 16 }} onClick={() => navigate(-1)}>返回</button>
      </div>

      {showPay && (
        <Portal><div className="modal-overlay" onClick={() => setShowPay(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">{paySet ? '修改支付密码' : '设置支付密码'}</div>
            <div className="modal-sub">支付密码为 6 位数字，用于转账、发红包和购买付费表情包</div>
            <form onSubmit={submitPay}>
              {paySet && (
                <div className="form-group">
                  <label className="form-label">原支付密码</label>
                  <input className="form-input" type="password" inputMode="numeric" maxLength={6} value={payOld} onChange={(e) => setPayOld(e.target.value.replace(/\D/g, ''))} placeholder="输入原支付密码" />
                </div>
              )}
              <div className="form-group">
                <label className="form-label">新支付密码</label>
                <input className="form-input" type="password" inputMode="numeric" maxLength={6} value={payNew} onChange={(e) => setPayNew(e.target.value.replace(/\D/g, ''))} placeholder="6 位数字" />
              </div>
              <div className="form-group">
                <label className="form-label">确认新密码</label>
                <input className="form-input" type="password" inputMode="numeric" maxLength={6} value={payConfirm} onChange={(e) => setPayConfirm(e.target.value.replace(/\D/g, ''))} placeholder="再次输入" />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowPay(false)} disabled={payBusy}>取消</button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={payBusy}>{payBusy ? '保存中...' : '确认'}</button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
