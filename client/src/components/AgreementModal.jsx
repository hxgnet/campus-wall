import { AppIcon } from './IconPicker.jsx';
import Portal from './Portal.jsx';
import { AGREEMENT_TEXT } from '../agreement.js';

// 用户协议与免责声明弹窗：注册、发帖、转账、红包、充值、表情包投稿等场景复用
export default function AgreementModal({ open, onClose, onAgree, agreeLabel = '我已阅读并同意' }) {
  if (!open) return null;
  return (
    <Portal>
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
          <h3><AppIcon name="ScrollText" size={18}/> 用户协议 · 隐私政策 · 免责声明</h3>
          <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.7, maxHeight: '60vh', overflowY: 'auto', textAlign: 'left' }}>
            {AGREEMENT_TEXT}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
            <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={onClose}>关闭</button>
            {onAgree && (
              <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={onAgree}>{agreeLabel}</button>
            )}
          </div>
        </div>
      </div>
    </Portal>
  );
}
