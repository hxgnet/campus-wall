import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import Portal from '../components/Portal.jsx';
import AgreementModal from '../components/AgreementModal.jsx';
import { appPrompt } from '../components/AppDialog.jsx';

const TYPE_LABEL = {
  admin_grant: '超管发放',
  admin_deduct: '超管收回',
  reclaim: '系统回收',
  transfer_in: '转账收入',
  transfer_out: '转账支出',
  withdraw: '提现',
  withdraw_refund: '提现退回',
  referral_reward: '邀请奖励',
};

export default function Wallet() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user?.uid || '';
  const [data, setData] = useState({ coins: 0, logs: [], sent: [], received: [] });
  const [referrals, setReferrals] = useState({ invited: [], total: 0 });
  const [showReward, setShowReward] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);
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

  const copyUid = async () => {
    if (!uid) return;
    try {
      await navigator.clipboard.writeText(uid);
      alert('UID 已复制，赞赏时请粘贴到留言中');
    } catch {
      await appPrompt('请复制你的 UID，赞赏时填写到留言中', uid);
    }
  };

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
    api.getReferrals().then((r) => { if (alive) setReferrals(r); }).catch(() => {});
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
          <div className="wallet-sub">鹏币可用于群聊红包、同学转账与购买表情包，可通过下方赞赏码充值</div>
          <button type="button" className="btn btn-secondary wallet-withdraw-entry" onClick={() => navigate('/withdraw')}>
            提现鹏币（200 鹏币 = 1 元）→
          </button>
        </div>

        <div className="detail-card" style={{ marginBottom: 16 }}>
          <strong>🎁 邀请新人赚鹏币</strong>
          <p className="anon-hint">分享你的 UID 作为邀请码。新人成功注册后，你和新人各自随机获得 10–100 鹏币。</p>
          <div className="uid-copy-row"><span>我的邀请码：<strong>{uid || '登录后查看'}</strong></span><button type="button" disabled={!uid} onClick={copyUid}>复制邀请码</button></div>
          <div className="anon-hint">已邀请 {referrals.total || 0} 人</div>
          {(referrals.invited || []).slice(0, 10).map((r) => <div key={r.invited_uid} className="wallet-row-sub">{r.nickname || '新用户'} · 邀请双方分别获得 {r.referrer_reward}/{r.invited_reward} 鹏币 · {r.created_at}</div>)}
        </div>

        <div className="wallet-recharge">
          <div className="wallet-recharge-head">
            <div>
              <strong>充值鹏币</strong>
              <div className="wallet-pay-status">扫码赞赏后由管理员核对发放</div>
            </div>
            <span className="recharge-ratio">1 元 = 100 鹏币</span>
          </div>
          <div className="wallet-recharge-body">
            <button type="button" className="reward-qr-btn" onClick={() => setShowReward(true)}>
              <img src="/reward-qr.png" alt="鹏币充值赞赏码" />
              <span>点击放大</span>
            </button>
            <div className="wallet-recharge-tips">
              <p>1. <strong>仅支持微信支付</strong>，扫码赞赏对应金额。</p>
              <p>2. <strong>赞赏留言必须填写你的 UID</strong>，否则无法发放鹏币。</p>
              <div className="uid-copy-row">
                <span>
                  我的 UID：
                  <button type="button" className="uid-link" onClick={() => navigate(`/profile/${uid}`)} disabled={!uid}>{uid || '未登录'}</button>
                </span>
                <button type="button" onClick={copyUid} disabled={!uid}>复制</button>
              </div>
              <p>3. 兑换比例 <strong>100 鹏币 = 1 元</strong>，例如赞赏 5 元发放 500 鹏币。</p>
              <p>4. 鹏币将在 <strong>4 个工作日内</strong>发放，可在下方资金记录查看。</p>
              <p className="legal-notice" style={{ textAlign: 'left' }}>
                赞赏前请阅读
                <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议与免责声明》</button>
                ，赞赏行为视为同意相关条款；鹏币不可提现。
              </p>
              <div className="recharge-help">
                <span>忘记填写 UID？</span>
                <a href="https://work.weixin.qq.com/ca/cawcde6393385f3cec" target="_blank" rel="noopener noreferrer">联系微信客服</a>
                <button type="button" onClick={() => navigate('/profile/hx_Gnet')}>查看 UID：hx_Gnet 主页</button>
              </div>
            </div>
          </div>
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

      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />

      {showReward && (
        <Portal>
          <div className="modal-overlay" onClick={() => setShowReward(false)}>
            <div className="modal-card qr-modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">充值鹏币</div>
              <div className="modal-sub">仅支持微信 · 1 元 = 100 鹏币 · 赞赏留言请填写 UID</div>
              <img src="/reward-qr.png" alt="鹏币充值赞赏码" className="qr-modal-img" />
              <div className="qr-modal-tip">我的 UID：<b>{uid || '未登录'}</b></div>
              <div className="qr-modal-tip small">忘记填写 UID：到「校园介绍」找客服，或搜索 UID hx_Gnet 发信息；鹏币将在 4 个工作日内发放。</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={copyUid} disabled={!uid}>复制 UID</button>
                <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => setShowReward(false)}>关闭</button>
              </div>
            </div>
          </div>
        </Portal>
      )}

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
