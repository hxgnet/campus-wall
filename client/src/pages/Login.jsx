import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import BrandMark from '../components/BrandMark.jsx';
import IdentityForm from '../components/IdentityForm.jsx';
import { isStrongPassword, PASSWORD_HINT } from '../passwordStrength.js';
import Portal from '../components/Portal.jsx';

const AGREEMENT_TEXT = `《鹏山校园墙用户协议与免责声明》

欢迎使用鹏山校园墙。注册、登录或继续使用本平台，即表示你已阅读并同意以下条款。

一、服务说明
1. 本平台为校园信息交流与互助服务，用户发布的内容仅代表发布者个人观点，不代表平台立场。
2. 平台内校园通知、活动等信息仅供参考，涉及教学、考试、安全等重要事项，请以学校官方通知为准。
3. 平台有权根据运营需要调整功能、限制部分服务或暂停维护。

二、账号与注册
1. 注册需提供真实、有效的必要信息；实名或定位信息仅用于身份校验与账号安全。
2. 账号仅限本人使用，禁止出租、出借、转让或买卖。因账号保管不善造成的损失由用户自行承担。
3. 请妥善保管登录密码与支付密码。任何通过你的账号进行的操作，视为你本人操作。

三、用户行为规范
1. 禁止发布违法、违规、色情、暴力、赌博、诈骗、侵权、广告刷屏等内容。
2. 禁止人身攻击、骚扰、歧视、造谣、恶意举报及泄露他人隐私。
3. 禁止冒充他人、冒充学校或工作人员，禁止利用技术手段干扰平台正常运行。
4. 管理员有权对违规内容删除、隐藏、退回，并对违规账号采取警告、禁言、封禁等措施。

四、内容与知识产权
1. 你对自己发布的内容拥有合法权利，并对其真实性、合法性承担全部责任。
2. 你授予平台在提供服务所必需的范围内展示、存储、缓存、分发该内容的非独占许可。
3. 禁止未经授权转载、盗用他人作品；因侵权产生的纠纷由发布者自行承担。

五、鹏币、充值与其他虚拟权益
1. 鹏币为平台内虚拟道具，仅可用于红包、转账、购买表情包等平台内功能，不可兑换现金，不可提现。
2. 充值仅支持微信赞赏码，兑换比例为 100 鹏币 = 1 元，一般在 4 个工作日内人工发放。
3. 赞赏留言未填写或填错 UID 可能导致无法发放；请按页面提示填写，并可通过校园介绍中的客服渠道或私信 hx_Gnet 联系处理。
4. 用户之间因转账、红包、赞赏、二手交易等产生的纠纷，由当事人自行协商解决。

六、隐私与数据
1. 平台会收集账号信息、发布内容、必要设备与日志信息，用于账号安全、内容审核与服务改进。
2. 敏感信息（如身份证号、支付密码）采用加密方式存储，仅在必要范围内使用，不向无关第三方提供。
3. 为提供存储与加速服务，数据可能存储于云服务商（如 Cloudflare、Supabase）所在区域。

七、免责声明
1. 用户发布、传播的内容及由此产生的一切后果，由发布者自行承担，平台不承担连带责任。
2. 平台不对用户之间的交易、转账、红包、赞赏、线下见面等行为及结果提供担保，因上述行为产生的财产损失或人身损害由当事人自行承担。
3. 因网络故障、设备问题、系统维护、黑客攻击、不可抗力或第三方服务（含云服务、支付渠道）异常，导致服务中断、数据延迟或丢失的，平台不承担间接损失或惩罚性赔偿，但会尽力恢复服务。
4. 平台已尽力审核内容，但无法保证全部信息真实、准确、完整；用户应自行判断并谨慎决策。
5. 因用户泄露密码、验证码、支付密码，或点击外部链接、向他人转账造成的损失，由用户自行承担。
6. 对恶意注册、攻击平台、批量发布垃圾信息等行为，平台有权依法追究责任。

八、协议变更与终止
1. 平台可根据法律法规或运营需要更新本协议，更新后在平台公示即生效，继续使用视为接受。
2. 若你不同意更新后的条款，应停止使用本平台；账号被注销或封禁后，相关数据将按法规与运营规则处理。

九、其他
1. 本协议未尽事宜，按照中华人民共和国法律法规及平台公示规则执行。
2. 因本协议产生的争议，双方应友好协商；协商不成的，可向平台所在地有管辖权的人民法院提起诉讼。`;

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
            <h3>📜 用户协议与免责声明</h3>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.7, maxHeight: '60vh', overflowY: 'auto', textAlign: 'left' }}>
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
