import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import AgreementModal from '../components/AgreementModal.jsx';

const RATE = 1000;
const STATUS = {
  pending: '待打款',
  paid: '已打款',
  rejected: '已拒绝 · 已退回',
};

export default function Withdraw() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user?.uid || '';
  const [coins, setCoins] = useState(0);
  const [records, setRecords] = useState([]);
  const [amount, setAmount] = useState('');
  const [account, setAccount] = useState('');
  const [realName, setRealName] = useState('');
  const [password, setPassword] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);
  const [busy, setBusy] = useState(false);
  const [latest, setLatest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [boundEmail, setBoundEmail] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);

  const load = async () => {
    try {
      const [wallet, list, me] = await Promise.all([api.getCoins(), api.getWithdrawals(), api.me()]);
      setCoins(Number(wallet.coins || 0));
      setRecords(list || []);
      setAccountEmail(me.email || '');
      setBoundEmail(me.bound_email || me.email || '');
      setEmailInput((prev) => prev || me.bound_email || me.email || '');
    } catch (e) {
      alert(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const saveBoundEmail = async () => {
    const email = emailInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { alert('请输入正确的邮箱地址'); return; }
    setSavingEmail(true);
    try {
      const r = await api.bindEmail(email);
      setBoundEmail(r.bound_email);
      setEmailInput(r.bound_email);
      alert('提现邮箱已绑定');
    } catch (e) {
      alert(e.message);
    } finally {
      setSavingEmail(false);
    }
  };

  const amountNum = Number(amount);
  const cny = Number.isFinite(amountNum) && amountNum > 0 ? (amountNum / RATE).toFixed(2) : '0.00';

  const submit = async (e) => {
    e.preventDefault();
    if (!Number.isInteger(amountNum) || amountNum < 1000) { alert('最低提现 1000 鹏币'); return; }
    if (amountNum % RATE !== 0) { alert('提现金额需为 1000 的整数倍'); return; }
    if (amountNum > coins) { alert('提现金额不能超过当前余额'); return; }
    if (!account.trim()) { alert('请填写收款微信号或手机号'); return; }
    if (!boundEmail) { alert('请先绑定提现邮箱'); return; }
    if (!/^\d{6}$/.test(password)) { alert('请输入 6 位数字支付密码（可在钱包设置）'); return; }
    if (!agreed) { alert('请先确认收款信息无误并同意《用户协议与免责声明》'); return; }
    setBusy(true);
    try {
      const r = await api.withdrawCoins(amountNum, account.trim(), realName.trim(), password);
      setCoins(Number(r.coins || 0));
      setLatest(r.withdrawal);
      setAmount('');
      setPassword('');
      setAgreed(false);
      await load();
      alert('提现申请已提交，请保存下方提现凭证');
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <div className="container">
        <button className="back-btn" onClick={() => navigate('/wallet')}>← 钱包</button>
        <h1 className="page-title">鹏币提现</h1>

        <div className="withdraw-hero">
          <div className="wallet-label">可提现鹏币</div>
          <div className="wallet-amount">🪙 {coins}</div>
          <div className="withdraw-rate">1000 鹏币 = 1 元 · 最低提现 1000 鹏币 · 仅支持微信收款</div>
        </div>

        <form className="detail-card withdraw-form" onSubmit={submit}>
          <div className="form-group">
            <label className="form-label">提现邮箱（必填）</label>
            {accountEmail ? (
              <>
                <div className="withdraw-email-shared">✉️ {accountEmail}</div>
                <div className="anon-hint">该账号使用邮箱注册，提现邮箱与账号邮箱共用，无需单独绑定或修改。</div>
              </>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="form-input"
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="name@example.com"
                  />
                  <button type="button" className="btn btn-secondary" onClick={saveBoundEmail} disabled={savingEmail}>
                    {savingEmail ? '保存中' : boundEmail ? '修改' : '绑定'}
                  </button>
                </div>
                <div className="anon-hint">
                  {boundEmail ? `已绑定：${boundEmail}（仅本人和超管可见）` : '提现前必须先绑定邮箱，否则无法提交申请。'}
                </div>
              </>
            )}
          </div>

          <div className="form-group">
            <label className="form-label">提现金额（鹏币）</label>
            <input
              className="form-input"
              type="number"
              min={1000}
              step={1000}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="例如 10000（=10 元）"
            />
            <div className="withdraw-quick">
              {[1000, 5000, 10000, 50000].map((v) => (
                <button type="button" key={v} onClick={() => setAmount(String(v))} disabled={v > coins}>{v}</button>
              ))}
              <button type="button" onClick={() => setAmount(String(Math.floor(coins / RATE) * RATE))} disabled={coins < RATE}>全部</button>
            </div>
            <div className="withdraw-preview">预计到账：<strong>¥ {cny}</strong></div>
          </div>

          <div className="form-group">
            <label className="form-label">收款微信（微信号或手机号）</label>
            <input className="form-input" value={account} onChange={(e) => setAccount(e.target.value)} maxLength={40} placeholder="请仔细核对，填错可能导致无法到账" />
          </div>
          <div className="form-group">
            <label className="form-label">收款人姓名（可选，便于核对）</label>
            <input className="form-input" value={realName} onChange={(e) => setRealName(e.target.value)} maxLength={20} placeholder="与微信实名一致" />
          </div>
          <div className="form-group">
            <label className="form-label">支付密码</label>
            <input className="form-input" type="password" inputMode="numeric" maxLength={6} value={password} onChange={(e) => setPassword(e.target.value.replace(/\D/g, ''))} placeholder="6 位数字，可在钱包设置" />
          </div>

          <label className="anon-toggle" style={{ alignItems: 'flex-start' }}>
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginTop: 3 }} />
            <span style={{ fontSize: 12, lineHeight: 1.6 }}>
              我已核对收款信息无误，理解鹏币不可逆、提现需人工审核，并同意
              <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议与免责声明》</button>
            </span>
          </label>

          <button className="btn btn-primary btn-block" type="submit" disabled={busy || coins < 1000}>
            {busy ? '提交中...' : coins < 1000 ? '余额不足 1000 鹏币' : '提交提现申请'}
          </button>
          <p className="legal-notice">提交后立即扣除鹏币；审核拒绝将原路退回。预计 4 个工作日内打款。</p>
        </form>

        <div className="withdraw-security">
          <div className="withdraw-security-title">🛡️ 安全与防伪</div>
          <ul>
            <li>支付密码由加密哈希存储，平台无法查看明文。</li>
            <li>每笔提现生成唯一单号与防伪校验码，仅本人和超管可见。</li>
            <li>凭证含动态水印与二维码，截图转发无效，以系统后台记录为准。</li>
            <li>同一时间仅允许一笔待处理提现，防止重复扣款。</li>
          </ul>
        </div>

        {latest && (
          <div className="voucher">
            <div className="voucher-watermark" aria-hidden="true">
              {Array.from({ length: 18 }).map((_, i) => (
                <span key={i}>{uid} · {latest.order_no}</span>
              ))}
            </div>
            <div className="voucher-head">
              <div>
                <div className="voucher-title">鹏山校园墙 · 提现凭证</div>
                <div className="voucher-sub">WITHDRAWAL VOUCHER</div>
              </div>
              <div className="voucher-seal">官方<br />防伪</div>
            </div>
            <div className="voucher-holo" />
            <div className="voucher-body">
              <div className="voucher-row"><span>提现单号</span><b>{latest.order_no}</b></div>
              <div className="voucher-row"><span>防伪校验码</span><b className="voucher-code">{latest.verify_code}</b></div>
              <div className="voucher-row"><span>提现金额</span><b>{latest.coins} 鹏币</b></div>
              <div className="voucher-row"><span>预计到账</span><b>¥ {latest.amount_cny}</b></div>
              <div className="voucher-row"><span>收款账户</span><b>{latest.account}</b></div>
              <div className="voucher-row"><span>提现邮箱</span><b>{latest.email || boundEmail}</b></div>
              <div className="voucher-row"><span>申请用户</span><b>{uid}</b></div>
              <div className="voucher-row"><span>状态</span><b>{STATUS[latest.status] || latest.status}</b></div>
            </div>
            <div className="voucher-qr">
              <QRCodeSVG value={`PSXYQ|${latest.order_no}|${latest.verify_code}|${uid}`} size={92} />
              <span>扫码核验</span>
            </div>
            <div className="voucher-foot">本凭证含动态水印与唯一校验码，仅用于核对提现记录；如有疑问请联系客服。</div>
          </div>
        )}

        <h2 className="section-title">提现记录</h2>
        {loading ? <div className="loading">加载中...</div> : records.length === 0 ? (
          <div className="empty">暂无提现记录</div>
        ) : (
          <div className="wallet-list">
            {records.map((r) => (
              <button type="button" key={r.id} className="wallet-row withdraw-row" onClick={() => setLatest(r)}>
                <div className="wallet-row-main">
                  <div className="wallet-row-title">
                    {r.coins} 鹏币 · ¥{r.amount_cny}
                    <span className={`withdraw-status ${r.status}`}>{STATUS[r.status] || r.status}</span>
                  </div>
                  <div className="wallet-row-sub">单号 {r.order_no} · 收款 {r.account}{r.email ? ` · 邮箱 ${r.email}` : ''}</div>
                  <div className="wallet-row-time">{r.created_at}</div>
                </div>
                <div className="wallet-row-delta minus">-{r.coins}</div>
              </button>
            ))}
          </div>
        )}

        <p className="legal-notice" style={{ textAlign: 'center', marginTop: 16 }}>
          提现遇到问题可在校园介绍中联系客服，或私信 UID：hx_Gnet
        </p>
      </div>
      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />
    </div>
  );
}
