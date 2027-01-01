import { AppIcon } from './IconPicker.jsx';
import { useState } from 'react';
import { useAuth } from '../AuthContext.jsx';
import { isStrongPassword, PASSWORD_HINT } from '../passwordStrength.js';
import { appConfirm } from './AppDialog.jsx';

// 旧邮箱用户（密码还存在本地、尚未迁移到 Supabase Auth）登录后强制弹出：
// 设置新密码 → 后端在 Supabase Auth 建号并关联 → 之后即可用新密码通过 Supabase 登录。
// 迁移完成前遮罩全站，阻止使用发帖、评论等主功能（后端 auth 中间件也会拦截）。
export default function ResetPasswordGate() {
  const { user, migratePassword, logout } = useAuth();
  const [pwd, setPwd] = useState('');
  const [pwd2, setPwd2] = useState('');
  const [loading, setLoading] = useState(false);

  if (!user || !user.must_reset_password) return null;

  const submit = async (e) => {
    e.preventDefault();
    if (pwd.length < 6) { alert('新密码至少 6 位'); return; }
    if (!isStrongPassword(pwd)) { alert(PASSWORD_HINT); return; }
    if (pwd !== pwd2) { alert('两次输入的密码不一致'); return; }
    setLoading(true);
    try {
      await migratePassword(pwd);
      alert('密码设置成功，已完成账号升级');
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        background: 'rgba(0,0,0,0.6)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
    >
      <div className="modal-box" style={{ maxWidth: 380, width: '100%' }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ textAlign: 'center' }}><AppIcon name="LockKeyhole" size={18}/> 设置新密码</h3>
        <p style={{ fontSize: 13, color: 'var(--text-light)', textAlign: 'center', marginBottom: 16, lineHeight: 1.6 }}>
          为提升账号安全，邮箱登录已升级。请设置一个新密码完成升级，之后即可用新密码登录。
        </p>
        <form onSubmit={submit}>
          <div className="form-group">
            <input
              className="form-input"
              type="password"
              placeholder="新密码（需大小写+数字+特殊字符）"
              value={pwd}
              onChange={(e) => setPwd(e.target.value)}
              autoFocus
            />
            <div style={{ fontSize: 11, color: 'var(--text-light)', marginTop: 6, lineHeight: 1.5 }}>
              密码需同时包含大小写字母、数字和特殊字符
            </div>
          </div>
          <div className="form-group">
            <input
              className="form-input"
              type="password"
              placeholder="再次输入新密码"
              value={pwd2}
              onChange={(e) => setPwd2(e.target.value)}
            />
          </div>
          <button className="btn btn-primary btn-block" disabled={loading} type="submit">
            {loading ? '升级中...' : '确认并完成升级'}
          </button>
        </form>
        <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 12 }}>
          完成前无法使用发帖、评论等功能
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
