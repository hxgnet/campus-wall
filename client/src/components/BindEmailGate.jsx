import { useState } from 'react';
import { useAuth } from '../AuthContext.jsx';
import { api } from '../api.js';

// 老用户（用户名注册、未绑定邮箱）登录后强制绑定邮箱，未绑定前遮罩整个应用，
// 阻止使用发帖、评论等主功能。新注册用户注册时已填邮箱，不会触发此遮罩。
export default function BindEmailGate() {
  const { user, updateUser, logout } = useAuth();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);

  // 未登录，或已绑定邮箱 → 不显示
  if (!user || user.email) return null;

  const submit = async (e) => {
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

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        background: 'rgba(0,0,0,0.6)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
    >
      <div className="modal-box" style={{ maxWidth: 380, width: '100%' }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ textAlign: 'center' }}>📧 绑定邮箱</h3>
        <p style={{ fontSize: 13, color: 'var(--text-light)', textAlign: 'center', marginBottom: 16, lineHeight: 1.6 }}>
          为保障账号安全，请先绑定你的邮箱。<br />绑定后即可用邮箱登录。
        </p>
        <form onSubmit={submit}>
          <div className="form-group">
            <input
              className="form-input"
              type="email"
              placeholder="请输入邮箱"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus
            />
          </div>
          <button className="btn btn-primary btn-block" disabled={loading}>
            {loading ? '绑定中...' : '绑定邮箱'}
          </button>
        </form>
        <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 12 }}>
          绑定前无法使用发帖、评论等功能
        </p>
        <button
          type="button"
          className="link-btn"
          style={{ display: 'block', margin: '12px auto 0', fontSize: 12 }}
          onClick={() => { if (confirm('确定退出登录吗？')) logout(); }}
        >
          退出登录
        </button>
      </div>
    </div>
  );
}
