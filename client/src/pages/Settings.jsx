import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import { useTheme } from '../ThemeContext.jsx';
import AgreementModal from '../components/AgreementModal.jsx';
import { appConfirm } from '../components/AppDialog.jsx';
import {
  clearLocalCache, getCachePreferences, setCachePreference, getLocalCacheInfo,
} from '../queryCache.js';

const CACHE_ITEMS = [
  { key: 'posts', icon: '📰', title: '帖子与内容', desc: '首页、各板块、帖子详情和相关内容' },
  { key: 'profiles', icon: '👤', title: '用户资料', desc: '公开主页、头像、关注信息' },
  { key: 'messages', icon: '💬', title: '私信数据', desc: '私信会话列表及允许预热的聊天数据' },
  { key: 'groups', icon: '👥', title: '群聊数据', desc: '群列表、群资料和群消息' },
  { key: 'media', icon: '🖼️', title: '图片与媒体', desc: '帖子图片、头像和表情图片；视频不自动整段下载' },
  { key: 'activities', icon: '🎉', title: '活动内容', desc: '活动列表、活动详情及相关信息' },
];
const formatBytes = (bytes) => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return (bytes / (1024 ** index)).toFixed(index > 1 ? 2 : 1) + ' ' + units[index];
};

export default function Settings() {
  const navigate = useNavigate();
  const { user, logout, switchAccount, removeSavedAccount, getSavedAccounts } = useAuth();
  const { dark, toggle, motion, toggleMotion } = useTheme();
  const [prefs, setPrefs] = useState(getCachePreferences);
  const [cacheInfo, setCacheInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);
  const [savedAccounts, setSavedAccounts] = useState(() => getSavedAccounts());
  const [switchingUid, setSwitchingUid] = useState('');

  const refreshCache = async () => {
    setCacheInfo(await getLocalCacheInfo());
  };
  useEffect(() => { refreshCache(); }, []);

  const toggleCache = (key) => {
    const next = setCachePreference(key, !prefs[key]);
    setPrefs(next);
  };
  const clearCategory = async (key, title) => {
    const ok = await appConfirm('确定清理「' + title + '」的本地缓存吗？清理后下次打开需要重新联网加载。', { okText: '清理缓存', danger: true });
    if (!ok) return;
    setBusy(true);
    await clearLocalCache(key);
    await refreshCache();
    setBusy(false);
  };
  const clearAll = async () => {
    const ok = await appConfirm('将清除本设备保存的校园墙帖子、资料、会话和图片缓存。不会删除服务器上的账号、帖子、私信或钱包记录。确定继续吗？', { okText: '清除全部缓存', danger: true });
    if (!ok) return;
    setBusy(true);
    await clearLocalCache('all');
    try { localStorage.removeItem('campus-wall:full-cache-at'); } catch {}
    await refreshCache();
    setBusy(false);
  };
  const changeAccount = async (uid) => {
    if (String(uid) === String(user?.uid)) return;
    setSwitchingUid(String(uid));
    try { await switchAccount(uid); setSavedAccounts(getSavedAccounts()); navigate('/'); }
    catch (err) { alert(err.message || '切换账号失败'); setSavedAccounts(getSavedAccounts()); }
    finally { setSwitchingUid(''); }
  };
  const forgetAccount = async (uid) => {
    const ok = await appConfirm('仅从本设备快捷列表移除此账号，不会注销账号或删除服务器数据。', { okText: '移除' });
    if (!ok) return; removeSavedAccount(uid); setSavedAccounts(getSavedAccounts());
  };

  const addAccount = () => { logout(); navigate('/login?add=1'); };
  const changeAccount = async (uid) => {
    if (accountBusy) return;
    setAccountBusy(true);
    try { await switchAccount(uid); navigate('/'); }
    catch (err) { alert(err?.message || '切换账号失败，请重新登录'); }
    finally { setAccountBusy(false); }
  };
  const forgetAccount = async (uid) => {
    const ok = await appConfirm('仅从此设备移除该账号的快捷登录记录，不会注销账号。', { okText: '移除记录', danger: true });
    if (ok) removeSavedAccount(uid);
  };
  const signOut = async () => {
    const ok = await appConfirm('退出当前账号？本地缓存会保留在此设备，之后可在设置中清理。', { okText: '退出登录' });
    if (!ok) return;
    logout();
    navigate('/');
  };

  return (
    <div className="page">
      <div className="container">
        <h1 className="page-title">⚙️ 设置</h1>
        <div className="settings-hero">
          <div className="settings-hero-title">{user ? (user.nickname || '校园墙用户') : '鹏山校园墙'}</div>
          <div className="settings-hero-sub">{user ? '账号设置、隐私管理与设备存储' : '偏好设置与本地缓存管理'} · 设置仅保存在当前设备</div>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">外观与体验</div>
          <button className="settings-row" onClick={toggle}>
            <span className="settings-row-icon">🌗</span>
            <span className="settings-row-main"><span className="settings-row-title">深色模式</span><span className="settings-row-desc">切换浅色或深色界面</span></span>
            <span className={'settings-switch' + (dark ? ' on' : '')} />
          </button>
          <button className="settings-row" onClick={toggleMotion}>
            <span className="settings-row-icon">🎬</span>
            <span className="settings-row-main"><span className="settings-row-title">界面过渡动画</span><span className="settings-row-desc">关闭后减少界面动画效果</span></span>
            <span className={'settings-switch' + (motion ? ' on' : '')} />
          </button>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">存储与缓存 · 选择允许保存到本机的内容</div>
          <div className="settings-cache-summary">
            <div className="settings-cache-stat"><strong>{formatBytes(cacheInfo?.totalBytes || 0)}</strong><small>当前可统计缓存占用</small></div>
            <div className="settings-cache-stat"><strong>{(cacheInfo?.queryItems || 0) + (cacheInfo?.mediaItems || 0)}</strong><small>缓存条目数量</small></div>
            <div className="settings-cache-stat"><strong>{formatBytes(cacheInfo?.queryBytes || 0)}</strong><small>帖子与资料数据</small></div>
            <div className="settings-cache-stat"><strong>{formatBytes(cacheInfo?.mediaBytes || 0)}</strong><small>图片媒体文件</small></div>
          </div>
          {CACHE_ITEMS.map((item) => (
            <div className="settings-row" key={item.key}>
              <span className="settings-row-icon">{item.icon}</span>
              <span className="settings-row-main"><span className="settings-row-title">{item.title}</span><span className="settings-row-desc">{item.desc}</span></span>
              <button type="button" className={'settings-switch' + (prefs[item.key] ? ' on' : '')} aria-label={'切换' + item.title + '缓存'} aria-pressed={!!prefs[item.key]} onClick={() => toggleCache(item.key)} />
              <button type="button" className="reply-link settings-danger" disabled={busy} onClick={() => clearCategory(item.key, item.title)}>清理</button>
            </div>
          ))}
          <div style={{ padding: '12px 15px', borderTop: '1px solid var(--border)' }}>
            <p className="settings-row-desc" style={{ margin: '0 0 10px' }}>开启后，应用会在空闲时后台预取内容并保存到本机。关闭只会停止后续主动缓存，不会自动删除已有缓存。实际占用受系统存储配额限制，浏览器或系统也可能回收部分缓存。</p>
            <button type="button" className="btn btn-danger" style={{ width: '100%' }} disabled={busy} onClick={clearAll}>{busy ? '正在清理…' : '清理全部本地缓存'}</button>
            <button type="button" className="btn btn-secondary" style={{ width: '100%', marginTop: 8 }} onClick={refreshCache}>↻ 刷新缓存占用</button>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">快捷切换账号</div>
          <div style={{ padding: '12px 15px' }}>
            <div className="settings-row-desc" style={{ marginBottom: 10 }}>最多保存 10 个已登录账号。点击即可切换，首次使用其他账号请先登录一次。</div>
            {savedAccounts.length ? savedAccounts.map((account) => (
              <div key={account.uid} className="settings-row">
                <img src={account.avatar || '/favicon.ico'} alt="" style={{ width: 38, height: 38, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                <span className="settings-row-main"><span className="settings-row-title">{account.nickname || account.username || '校园墙用户'}{String(account.uid) === String(user?.uid) ? '（当前）' : ''}</span><span className="settings-row-desc">UID：{account.uid}</span></span>
                {String(account.uid) !== String(user?.uid) && <><button type="button" className="reply-link" disabled={!!switchingUid} onClick={() => changeAccount(account.uid)}>{switchingUid === String(account.uid) ? '切换中…' : '切换'}</button><button type="button" className="reply-link settings-danger" disabled={!!switchingUid} onClick={() => forgetAccount(account.uid)}>移除</button></>}
              </div>
            )) : <div className="settings-row-desc">暂未保存账号。登录后会自动加入快捷列表。</div>}
            <button type="button" className="btn btn-secondary" style={{ width: '100%', marginTop: 10 }} onClick={() => navigate('/login')}>＋ 登录 / 添加其他账号</button>
            <p className="settings-row-desc" style={{ margin: '10px 0 0' }}>快捷切换会在本设备保存登录令牌，不保存密码。请勿在他人共用的设备上启用；移除账号只清除本机快捷入口。</p>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">快捷切换账号</div>
          <div style={{ padding: '12px 15px' }}>
            <p className="settings-row-desc" style={{ margin: '0 0 10px' }}>最多保存 8 个账号的登录状态。点击即可切换，无需反复输入密码；不会保存账号密码。</p>
            {accounts.map((account) => (
              <div key={account.uid} className="settings-row" style={{ border: '1px solid var(--border)', borderRadius: 12, marginBottom: 8, padding: 10 }}>
                <img src={account.avatar || '/favicon.ico'} alt="" style={{ width: 38, height: 38, borderRadius: '50%', objectFit: 'cover', background: 'var(--surface)' }} />
                <span className="settings-row-main">
                  <span className="settings-row-title">{account.nickname || '校园墙用户'}{user?.uid === account.uid ? '（当前）' : ''}</span>
                  <span className="settings-row-desc">UID：{account.uid}</span>
                </span>
                {user?.uid !== account.uid && <button type="button" className="btn btn-secondary" disabled={accountBusy} onClick={() => changeAccount(account.uid)}>{accountBusy ? '切换中…' : '切换'}</button>}
                <button type="button" className="reply-link settings-danger" onClick={() => forgetAccount(account.uid)}>移除</button>
              </div>
            ))}
            <button type="button" className="btn btn-primary" style={{ width: '100%', marginTop: 4 }} onClick={addAccount}>＋ 添加 / 登录其他账号</button>
            <p className="settings-row-desc" style={{ margin: '9px 0 0' }}>安全提示：快捷登录凭证保存在本机。请勿在他人可使用的设备上保存多个账号。</p>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">账号与隐私</div>
          {user && <>
            <button className="settings-row settings-action" onClick={() => navigate('/profile/' + user.uid)}><span className="settings-row-icon">🪪</span><span className="settings-row-main"><span className="settings-row-title">个人资料与公开信息</span><span className="settings-row-desc">修改昵称、头像、性别、联系方式及公开范围</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/wallet')}><span className="settings-row-icon">🔐</span><span className="settings-row-main"><span className="settings-row-title">支付密码与钱包</span><span className="settings-row-desc">管理支付密码、鹏币和交易记录</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/friends')}><span className="settings-row-icon">🛡️</span><span className="settings-row-main"><span className="settings-row-title">好友与关系</span><span className="settings-row-desc">查看好友、亲密关系和互动关系</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/notifications')}><span className="settings-row-icon">🔔</span><span className="settings-row-main"><span className="settings-row-title">通知中心</span><span className="settings-row-desc">系统消息、好友请求和互动通知</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/favorites')}><span className="settings-row-icon">⭐</span><span className="settings-row-main"><span className="settings-row-title">我的收藏</span><span className="settings-row-desc">查看收藏的帖子</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/messages')}><span className="settings-row-icon">💬</span><span className="settings-row-main"><span className="settings-row-title">私信与群聊</span><span className="settings-row-desc">进入会话列表与群聊</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/profile/' + user.uid + '#account')}><span className="settings-row-icon">🗑️</span><span className="settings-row-main"><span className="settings-row-title">账号注销申请</span><span className="settings-row-desc">查看注销说明与申请进度</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={signOut}><span className="settings-row-icon">🚪</span><span className="settings-row-main"><span className="settings-row-title">退出登录</span><span className="settings-row-desc">退出当前账号，不会自动删除本地缓存</span></span><span>›</span></button>
          </>}
          {!user && <button className="settings-row settings-action" onClick={() => navigate('/login')}><span className="settings-row-icon">🔑</span><span className="settings-row-main"><span className="settings-row-title">登录 / 注册</span><span className="settings-row-desc">登录后管理个人账号</span></span><span>›</span></button>}
        </div>

        <div className="settings-section">
          <div className="settings-section-title">帮助与关于</div>
          <button className="settings-row settings-action" onClick={() => setShowAgreement(true)}><span className="settings-row-icon">📜</span><span className="settings-row-main"><span className="settings-row-title">用户协议与隐私说明</span><span className="settings-row-desc">查看本地缓存、数据使用和平台规则</span></span><span>›</span></button>
          <button className="settings-row settings-action" onClick={() => navigate('/about')}><span className="settings-row-icon">🏫</span><span className="settings-row-main"><span className="settings-row-title">关于校园墙 / 联系客服</span><span className="settings-row-desc">版本、校园介绍与问题反馈</span></span><span>›</span></button>
          <button className="settings-row settings-action" onClick={() => navigate('/apply')}><span className="settings-row-icon">📨</span><span className="settings-row-main"><span className="settings-row-title">意见反馈与申请</span><span className="settings-row-desc">提交问题、建议或账号相关申请</span></span><span>›</span></button>
        </div>
        <div className="anon-hint" style={{ textAlign: 'center', padding: '4px 0 18px' }}>鹏山校园墙 · 让校园交流更方便</div>
      </div>
      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />
    </div>
  );
}
