import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import BrandMark from '../components/BrandMark.jsx';
import IdentityForm from '../components/IdentityForm.jsx';
import { isStrongPassword, PASSWORD_HINT } from '../passwordStrength.js';
import Portal from '../components/Portal.jsx';

const AGREEMENT_TEXT = `《鹏山校园墙用户协议》

1. 本平台仅供校园内交流使用，禁止发布违法、违规、色情、暴力、诈骗等内容。
2. 禁止人身攻击、骚扰、歧视、泄露他人隐私等行为。
3. 用户应对自己发布的内容承担全部法律责任。
4. 注册即表示同意平台收集你的昵称、发帖内容等必要信息用于服务运行与安全风控。
5. 管理员有权对违规内容进行删除、对违规账号进行封禁。
6. 本协议最终解释权归平台所有。`;

export default function Login() {
  const [mode, setMode] = useState('login');
  const [regMode, setRegMode] = useState('email'); // 注册子模式：邮箱 / 实名 / 定位
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [agreement, setAgreement] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);
  const [loading, setLoading] = useState(false);
  const { login, register, registerIdentity, registerLocation } = useAuth();
  const navigate = useNavigate();

  const getGeo = () => new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('当前环境不支持定位')); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });

  // 定位注册：必须先授权定位，且必须设置用户名和密码；注册后只能用用户名登录
  const submitLocation = async (e) => {
    e.preventDefault();
    if (!agreement) { alert('请先阅读并同意《用户协议》'); return; }
    const u = username.trim();
    if (u.length < 3 || u.length > 20) { alert('用户名需 3-20 位'); return; }
    if (password.length < 6) { alert('密码至少 6 位'); return; }
    setLoading(true);
    try {
      const geo = await getGeo();
      await registerLocation({
        username: u, password, nickname: nickname.trim(),
        latitude: geo.latitude, longitude: geo.longitude,
      });
      navigate('/');
    } catch (err) {
      if (err && (err.code === 1 || err.code === 2 || err.code === 3)) {
        alert('定位注册必须授权并获取定位：请在系统设置中允许本应用获取位置后重试');
      } else {
        alert(err.message || '定位注册失败，请稍后重试');
      }
    } finally {
      setLoading(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (mode === 'register' && !agreement) {
      alert('请先阅读并同意《用户协议》');
      return;
    }
    if (!cleanEmail) {
      alert(mode === 'login' ? '请输入邮箱或用户名' : '请输入邮箱');
      return;
    }
    // 仅注册时强制校验邮箱格式；登录允许「邮箱 或 用户名」（老用户兼容）
    if (mode === 'register' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      alert('请输入正确的邮箱格式');
      return;
    }
    if (password.length < 6) { alert('密码至少 6 位'); return; }
    // 邮箱注册走 Supabase Auth，需满足强密码策略
    if (mode === 'register' && !isStrongPassword(password)) { alert(PASSWORD_HINT); return; }
    setLoading(true);
    try {
      if (mode === 'login') {
        await login(cleanEmail, password);
      } else {
        // 用户名（个性 ID）可选；填写了才校验长度
        if (username.trim() && username.trim().length < 3) { alert('用户名至少 3 位'); return; }
        const res = await register(cleanEmail, password, nickname, username.trim());
        // 邮箱注册走 Supabase，默认开启确认邮件：未确认时不返回 token，提示查收邮件并切回登录
        if (res && !res.token) {
          alert(res.message || '注册成功，请前往邮箱点击确认链接完成验证后登录');
          setMode('login');
          setEmail(cleanEmail);
          setPassword('');
          return;
        }
      }
      navigate('/');
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  // 实名注册：IdentityForm 本地预校验通过后回调，这里再校验用户名/密码/协议并调用注册接口
  const submitIdentity = async (idPayload) => {
    if (!agreement) { alert('请先阅读并同意《用户协议》'); return; }
    const u = username.trim();
    if (u.length < 3 || u.length > 20) { alert('用户名需 3-20 位'); return; }
    if (password.length < 6) { alert('密码至少 6 位'); return; }
    setLoading(true);
    try {
      await registerIdentity({
        username: u, password, nickname: nickname.trim(), agreement: true, ...idPayload,
      });
      navigate('/');
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page">
      <div className="container" style={{ maxWidth: 380, marginTop: 28 }}>
        <div className="hero-card" style={{ marginTop: 0 }}>
          <div style={{ marginBottom: 12 }}><BrandMark size={54} /></div>
          <div className="hero-kicker">石狮市鹏山实验学校</div>
          <div className="hero-title">鹏山校园墙</div>
          <div className="hero-slogan" style={{ marginBottom: 0 }}>以青春之我，建青春之鹏山</div>
        </div>
        <div className="detail-card">
          <h2 style={{ textAlign: 'center', marginBottom: 20 }}>{mode === 'login' ? '🔐 登录' : '📝 注册'}</h2>
          <div className="cat-tabs" style={{ justifyContent: 'center', marginBottom: 16 }}>
            <button className={`cat-tab ${mode === 'login' ? 'active' : ''}`} onClick={() => setMode('login')}>登录</button>
            <button className={`cat-tab ${mode === 'register' ? 'active' : ''}`} onClick={() => setMode('register')}>注册</button>
          </div>
          {mode === 'register' && (
            <div className="cat-tabs" style={{ justifyContent: 'center', marginBottom: 16 }}>
              <button className={`cat-tab ${regMode === 'email' ? 'active' : ''}`} onClick={() => setRegMode('email')}>📧 邮箱</button>
              <button className={`cat-tab ${regMode === 'identity' ? 'active' : ''}`} onClick={() => setRegMode('identity')}>🪪 实名</button>
              <button className={`cat-tab ${regMode === 'location' ? 'active' : ''}`} onClick={() => setRegMode('location')}>📍 定位</button>
            </div>
          )}
          {mode === 'register' && regMode === 'location' ? (
            <form onSubmit={submitLocation}>
              <div className="form-group">
                <input className="form-input" placeholder="用户名（3-20 位，将作为登录账号）" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
              </div>
              <div className="form-group">
                <input className="form-input" placeholder="昵称（选填）" value={nickname} onChange={(e) => setNickname(e.target.value)} />
              </div>
              <div className="form-group">
                <input className="form-input" type="password" placeholder="密码（至少 6 位）" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              </div>
              <label className="anon-toggle" style={{ alignItems: 'flex-start', marginBottom: 12 }}>
                <input type="checkbox" checked={agreement} onChange={(e) => setAgreement(e.target.checked)} style={{ marginTop: 3 }} />
                <span style={{ fontSize: 13, lineHeight: 1.5 }}>
                  我已阅读并同意
                  <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议》</button>
                </span>
              </label>
              <button className="btn btn-primary btn-block" disabled={loading}>
                {loading ? '正在获取定位...' : '📍 授权定位并注册'}
              </button>
              <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 12, lineHeight: 1.6 }}>
                定位仅用于注册，必须授权并成功获取；注册后请使用用户名和密码登录。
              </p>
            </form>
          ) : mode === 'register' && regMode === 'identity' ? (
            <>
              <div className="form-group">
                <input className="form-input" placeholder="用户名（3-20 位，将作为登录账号）" value={username} onChange={(e) => setUsername(e.target.value)} />
              </div>
              <div className="form-group">
                <input className="form-input" placeholder="昵称" value={nickname} onChange={(e) => setNickname(e.target.value)} />
              </div>
              <div className="form-group">
                <input className="form-input" type="password" placeholder="密码（至少 6 位）" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <label className="anon-toggle" style={{ alignItems: 'flex-start', marginBottom: 12 }}>
                <input type="checkbox" checked={agreement} onChange={(e) => setAgreement(e.target.checked)} style={{ marginTop: 3 }} />
                <span style={{ fontSize: 13, lineHeight: 1.5 }}>
                  我已阅读并同意
                  <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议》</button>
                </span>
              </label>
              <IdentityForm onSubmit={submitIdentity} loading={loading} submitText="注册并完成实名验证" />
              <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 12, lineHeight: 1.6 }}>
                五项信息需与身份证相互印证才能通过；实名账号只能使用用户名登录，信息加密存储。
              </p>
            </>
          ) : (
            <form onSubmit={submit}>
              <div className="form-group">
                <input className="form-input" type={mode === 'login' ? 'text' : 'email'} placeholder={mode === 'login' ? '邮箱或用户名（老用户可输原用户名）' : '邮箱'} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete={mode === 'login' ? 'username' : 'email'} autoFocus />
              </div>
              {mode === 'register' && (
                <>
                  <div className="form-group">
                    <input className="form-input" placeholder="用户名（选填，个性 ID）" value={username} onChange={(e) => setUsername(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <input className="form-input" placeholder="昵称" value={nickname} onChange={(e) => setNickname(e.target.value)} />
                  </div>
                </>
              )}
              <div className="form-group">
                <input className="form-input" type="password" placeholder={mode === 'register' ? '密码（需大小写+数字+特殊字符）' : '密码'} value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              {mode === 'register' && (
                <label className="anon-toggle" style={{ alignItems: 'flex-start', marginBottom: 12 }}>
                  <input type="checkbox" checked={agreement} onChange={(e) => setAgreement(e.target.checked)} style={{ marginTop: 3 }} />
                  <span style={{ fontSize: 13, lineHeight: 1.5 }}>
                    我已阅读并同意
                    <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议》</button>
                  </span>
                </label>
              )}
              <button className="btn btn-primary btn-block" disabled={loading}>
                {loading ? '处理中...' : (mode === 'login' ? '登录' : '注册')}
              </button>
            </form>
          )}
          {!(mode === 'register' && (regMode === 'identity' || regMode === 'location')) && (
            <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 16 }}>
              {mode === 'register'
                ? '邮箱将作为登录账号，用户名可不填'
                : '使用邮箱或用户名登录；老用户登录后需绑定邮箱或完成实名'}
            </p>
          )}
        </div>
      </div>

      {showAgreement && (
        <Portal><div className="modal-overlay" onClick={() => setShowAgreement(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <h3>📜 用户协议</h3>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.7, maxHeight: 320, overflowY: 'auto', textAlign: 'left' }}>
              {AGREEMENT_TEXT}
            </div>
            <button className="btn btn-primary btn-block" style={{ marginTop: 16 }} onClick={() => { setAgreement(true); setShowAgreement(false); }}>
              我已阅读并同意
            </button>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
