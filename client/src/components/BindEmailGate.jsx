import { AppIcon } from './IconPicker.jsx';
import { useState } from 'react';
import { useAuth } from '../AuthContext.jsx';
import { api } from '../api.js';
import IdentityForm from './IdentityForm.jsx';
import { appConfirm } from './AppDialog.jsx';

// 老用户（用户名注册、既未绑定邮箱也未实名）登录后强制完成验证，二选一：
//   绑定邮箱 或 身份证实名。完成其一前遮罩整个应用，阻止使用发帖、评论等主功能。
export default function BindEmailGate() {
  const { user, updateUser, logout, switching } = useAuth();
  const [gateMode, setGateMode] = useState('email'); // email | identity
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);

  const recoveryRequired = Boolean(user?.id_recovery_required);
  // 实名密文无法恢复时优先要求重新实名，即使账号已绑定邮箱也不能跳过。
  if (switching || !user || user.is_location_account || (!recoveryRequired && (String(user.email || user.bound_email || '').trim() || user.id_verified))) return null;

  const bindEmail = async (e) => {
    e.preventDefault();
    const em = email.trim();
    if (!em) { alert('请输入邮箱'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      alert('请输入正确的邮箱格式');
      return;
    }
    setLoading(true);
    try {
      await api.updateProfile({ email: em });
      updateUser({ ...user, email: em });
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  const verifyIdentity = async (payload) => {
    setLoading(true);
    try {
      await api.verifyIdentity(payload);
      updateUser({ ...user, id_verified: true, id_recovery_required: false });
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 1400,
        background: 'rgba(0,0,0,0.6)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
    >
      <div className="modal-box" style={{ maxWidth: 380, width: '100%' }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ textAlign: 'center' }}><AppIcon name="ShieldCheck" size={18}/> 完成账号验证</h3>
        {recoveryRequired ? (
          <>
            <p style={{ fontSize: 13, color: 'var(--text-light)', textAlign: 'center', marginBottom: 16, lineHeight: 1.7 }}>
              检测到历史实名资料无法使用当前加密密钥读取。原有记录会保留，请重新填写实名资料以恢复账号实名状态。
            </p>
            <IdentityForm onSubmit={verifyIdentity} loading={loading} submitText="重新提交实名信息" />
          </>
        ) : (
          <>
            <p style={{ fontSize: 13, color: 'var(--text-light)', textAlign: 'center', marginBottom: 16, lineHeight: 1.6 }}>
              为保障账号安全，请任选其一完成验证后再使用：绑定邮箱，或完成身份证实名。
            </p>
            <div className="cat-tabs" style={{ justifyContent: 'center', marginBottom: 16 }}>
              <button className={`cat-tab ${gateMode === 'email' ? 'active' : ''}`} onClick={() => setGateMode('email')}><AppIcon name="Mail" size={16}/> 绑定邮箱</button>
              <button className={`cat-tab ${gateMode === 'identity' ? 'active' : ''}`} onClick={() => setGateMode('identity')}><AppIcon name="ContactRound" size={16}/> 实名认证</button>
            </div>
            {gateMode === 'email' ? (
              <form onSubmit={bindEmail}>
                <div className="form-group">
                  <input className="form-input" type="email" placeholder="请输入邮箱" value={email}
                    onChange={(e) => setEmail(e.target.value)} autoFocus />
                </div>
                <button className="btn btn-primary btn-block" disabled={loading}>
                  {loading ? '绑定中...' : '绑定邮箱'}
                </button>
                <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 12 }}>
                  绑定后即可用邮箱登录
                </p>
              </form>
            ) : (
              <>
                <IdentityForm onSubmit={verifyIdentity} loading={loading} submitText="提交并完成实名" />
                <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 12, lineHeight: 1.6 }}>
                  五项信息需与身份证相互印证；实名后只能使用用户名登录。
                </p>
              </>
            )}
          </>
        )}
        <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 12 }}>
          验证前无法使用发帖、评论等功能
        </p>
        <button
          type="button"
          className="link-btn"
          style={{ display: 'block', margin: '12px auto 0', fontSize: 12 }}
          onClick={async () => { if (await appConfirm('确定退出登录吗？')) logout(); }}
        >
          退出登录
        </button>
      </div>
    </div>
  );
}
