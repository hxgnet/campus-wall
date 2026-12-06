import { QRCodeSVG } from 'qrcode.react';

export const WITHDRAW_STATUS = {
  pending: '待打款',
  paid: '已打款',
  rejected: '已拒绝 · 已退回',
};

// 提现凭证：用户页与超管审核页共用同一套防伪样式
export default function WithdrawVoucher({ data, uid, emailFallback = '' }) {
  if (!data) return null;
  const owner = uid || data.uid || '';
  const email = data.email || emailFallback || '未绑定';
  return (
    <div className="voucher">
      <div className="voucher-watermark" aria-hidden="true">
        {Array.from({ length: 18 }).map((_, i) => (
          <span key={i}>{owner} · {data.order_no}</span>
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
        <div className="voucher-row"><span>提现单号</span><b>{data.order_no}</b></div>
        <div className="voucher-row"><span>防伪校验码</span><b className="voucher-code">{data.verify_code}</b></div>
        <div className="voucher-row"><span>提现金额</span><b>{data.coins} 鹏币</b></div>
        <div className="voucher-row"><span>预计到账</span><b>¥ {data.amount_cny}</b></div>
        <div className="voucher-row"><span>收款账户</span><b>{data.account}</b></div>
        <div className="voucher-row"><span>提现邮箱</span><b>{email}</b></div>
        <div className="voucher-row"><span>申请用户</span><b>{owner}</b></div>
        <div className="voucher-row"><span>状态</span><b>{WITHDRAW_STATUS[data.status] || data.status}</b></div>
      </div>
      <div className="voucher-qr">
        <QRCodeSVG value={`PSXYQ|${data.order_no}|${data.verify_code}|${owner}`} size={92} />
        <span>扫码核验</span>
      </div>
      <div className="voucher-foot">本凭证含动态水印与唯一校验码，仅用于核对提现记录；如有疑问请联系客服。</div>
    </div>
  );
}
