import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';
import { useTheme } from '../ThemeContext.jsx';
import AgreementModal from '../components/AgreementModal.jsx';
import Portal from '../components/Portal.jsx';
import { appConfirm, appPrompt } from '../components/AppDialog.jsx';
import { api } from '../api.js';
import { AppIcon } from '../components/IconPicker.jsx';
import {
  clearLocalCache, getCachePreferences, setCachePreference, getLocalCacheInfo,
} from '../queryCache.js';
import { exportChatHistoryFile, importChatHistoryFile, getChatHistoryCount } from '../chatHistory.js';

const CACHE_ITEMS = [
  { key: 'posts', icon: 'Newspaper', title: '帖子与内容', desc: '首页、各板块、帖子详情和相关内容' },
  { key: 'profiles', icon: 'UserRound', title: '用户资料', desc: '公开主页、头像、关注信息' },
  { key: 'messages', icon: 'MessageCircle', title: '私信数据', desc: '私信会话列表及允许预热的聊天数据' },
  { key: 'groups', icon: 'Users', title: '群聊数据', desc: '群列表、群资料和群消息' },
  { key: 'media', icon: 'Images', title: '图片与媒体', desc: '帖子图片、头像和表情图片；视频不自动整段下载' },
  { key: 'activities', icon: 'CalendarDays', title: '活动内容', desc: '活动列表、活动详情及相关信息' },
  { key: 'store', icon: 'ShoppingBag', title: '商品与表情包', desc: '官方商品、表情包市场和商品详情' },
  { key: 'notifications', icon: 'Bell', title: '通知数据', desc: '通知记录保存在本机 IndexedDB 并按账号隔离；清理只删除本机副本，不删除服务器通知' },
  { key: 'friends', icon: 'HeartHandshake', title: '好友与亲密关系', desc: '好友列表、申请和亲密关系资料' },
];
const THEME_PRESETS = [
  { name: '经典青绿', color: '#0e5a6b' },
  { name: '晴空蓝', color: '#2878d0' },
  { name: '梦幻紫', color: '#7652c8' },
  { name: '樱花粉', color: '#d45b8a' },
  { name: '活力橙', color: '#df762f' },
  { name: '薄荷绿', color: '#26936f' },
  { name: '曜石灰', color: '#46515c' },
];
function hsbToHex(h, s, v) {
  const sat = s / 100; const val = v / 100;
  const chroma = val * sat; const x = chroma * (1 - Math.abs((h / 60) % 2 - 1)); const m = val - chroma;
  let rgb = h < 60 ? [chroma, x, 0] : h < 120 ? [x, chroma, 0] : h < 180 ? [0, chroma, x] : h < 240 ? [0, x, chroma] : h < 300 ? [x, 0, chroma] : [chroma, 0, x];
  return '#' + rgb.map(n => Math.round((n + m) * 255).toString(16).padStart(2, '0')).join('');
}

const formatBytes = (bytes) => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return (bytes / (1024 ** index)).toFixed(index > 1 ? 2 : 1) + ' ' + units[index];
};

export default function Settings() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, logout, switchAccount, removeSavedAccount, getSavedAccounts } = useAuth();
  const { dark, toggle, motion, toggleMotion, accent, setAccent, uiScale, setUiScale, uiStyle, setUiStyle } = useTheme();
  const [prefs, setPrefs] = useState(getCachePreferences);
  const [settingsTab, setSettingsTab] = useState(() => ['display','cache','account','about'].includes(searchParams.get('tab')) ? searchParams.get('tab') : 'display');
  const changeSettingsTab = (tab) => {
    setSettingsTab(tab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };
  const [cacheInfo, setCacheInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);
  const [showDeletion, setShowDeletion] = useState(false);
  const [deletionFiles, setDeletionFiles] = useState([]);
  const [deletionNote, setDeletionNote] = useState('');
  const [deletionRequests, setDeletionRequests] = useState([]);
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [chatBackupBusy, setChatBackupBusy] = useState(false);
  const [chatHistoryCount, setChatHistoryCount] = useState(0);
  const chatBackupInputRef = useRef(null);
  const [savedAccounts, setSavedAccounts] = useState(() => getSavedAccounts());
  const [switchingUid, setSwitchingUid] = useState('');
  const [themeCoins, setThemeCoins] = useState(null);
  const [themeBusy, setThemeBusy] = useState(false);
  const [hue, setHue] = useState(190);
  const [saturation, setSaturation] = useState(78);
  const [brightness, setBrightness] = useState(82);
  const customThemeColor = hsbToHex(hue, saturation, brightness);

  useEffect(() => { setSettingsTab(['display','cache','account','about'].includes(searchParams.get('tab')) ? searchParams.get('tab') : 'display'); }, [searchParams]);
  useEffect(() => {
    if (!user?.uid || settingsTab !== 'account') return;
    let active = true;
    api.getMyDeletionRequests().then((items) => { if (active) setDeletionRequests(Array.isArray(items) ? items : []); }).catch(() => {});
    return () => { active = false; };
  }, [user?.uid, settingsTab]);

  const submitDeletion = async () => {
    if (!deletionFiles.length) { alert('请上传一张智学网卷子图片'); return; }
    setDeletionBusy(true);
    try {
      await api.requestAccountDeletion(deletionFiles, deletionNote);
      setShowDeletion(false);
      setDeletionFiles([]);
      setDeletionNote('');
      const items = await api.getMyDeletionRequests().catch(() => []);
      setDeletionRequests(Array.isArray(items) ? items : []);
      alert('注销申请已提交，请等待超级管理员审核');
    } catch (e) { alert(e.message || '提交失败'); }
    finally { setDeletionBusy(false); }
  };

  const refreshCache = async () => {
    setCacheInfo(await getLocalCacheInfo());
  };
  useEffect(() => { refreshCache(); }, []);
  useEffect(() => {
    let active = true;
    if (!user?.uid) { setChatHistoryCount(0); return () => { active = false; }; }
    getChatHistoryCount(user.uid).then((count) => { if (active) setChatHistoryCount(count); }).catch(() => {});
    return () => { active = false; };
  }, [user?.uid]);
  useEffect(() => {
    let active = true;
    if (!user) { setThemeCoins(null); setAccent(null); return () => { active = false; }; }
    api.getTheme().then((result) => {
      if (!active) return;
      setThemeCoins(Number(result.coins || 0));
      setAccent(result.color || null);
    }).catch(() => {});
    return () => { active = false; };
  }, [user?.uid]);

  const purchaseTheme = async (mode, color) => {
    if (!user) { alert('请先登录后再购买主题色'); return; }
    const cost = mode === 'custom' ? 10 : 5;
    if (themeCoins != null && themeCoins < cost) { alert('鹏币不足，需要 ' + cost + ' 鹏币'); return; }
    setThemeBusy(true);
    try {
      const payPassword = await appPrompt(`购买主题色需要支付 ${cost} 鹏币，请输入 6 位支付密码`, '', { title: '确认付款', placeholder: '6 位数字支付密码', inputType: 'password', inputMode: 'numeric', maxLength: 6 });
    if (payPassword === null) return;
    if (!/^\d{6}$/.test(payPassword)) { alert('请输入正确的 6 位数字支付密码'); return; }
      const result = await api.purchaseTheme(mode, color, payPassword);
      setAccent(result.color);
      setThemeCoins(Number(result.coins || 0));
      alert('主题色已应用，扣除 ' + cost + ' 鹏币');
    } catch (e) { alert(e.message || '主题色购买失败'); }
    finally { setThemeBusy(false); }
  };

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
  const exportChatBackup = async () => {
    if (!user?.uid) { alert('请先登录后再导出聊天记录'); return; }
    setChatBackupBusy(true);
    try {
      const count = await exportChatHistoryFile(user.uid);
      alert(`已导出本设备保存的 ${count} 条聊天记录。请妥善保管备份文件。`);
    } catch (e) { alert(e.message || '聊天记录导出失败'); }
    finally { setChatBackupBusy(false); }
  };
  const importChatBackup = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !user?.uid) return;
    setChatBackupBusy(true);
    try {
      const count = await importChatHistoryFile(user.uid, file);
      setChatHistoryCount(await getChatHistoryCount(user.uid));
      alert(`已导入 ${count} 条聊天记录。重新打开私聊或群聊后会与本地记录合并。`);
    } catch (e) { alert(e.message || '聊天记录导入失败'); }
    finally { setChatBackupBusy(false); }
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

  const signOut = async () => {
    const ok = await appConfirm('退出当前账号？本地缓存会保留在此设备，之后可在设置中清理。', { okText: '退出登录' });
    if (!ok) return;
    logout();
    navigate('/');
  };

  return (
    <div className="page settings-page">
      <div className="container settings-container">
        <header className="settings-page-heading"><span className="page-eyebrow">PREFERENCES · PRIVACY</span><h1 className="page-title">设置与隐私</h1><p>调整外观、设备存储和账号安全选项。</p></header>
        <div className="settings-hero">
          <div className="settings-hero-title">{user ? (user.nickname || '校园墙用户') : '鹏山校园墙'}</div>
          <div className="settings-hero-sub">{user ? '账号设置、隐私管理与设备存储' : '偏好设置与本地缓存管理'} · 设置仅保存在当前设备</div>
        </div>
        <div className="settings-tabs" role="tablist" aria-label="设置分类">
          {[
            { id: 'display', label: '显示与主题', icon: 'SunMoon' },
            { id: 'cache', label: '存储与缓存', icon: 'Database' },
            { id: 'account', label: '账号', icon: 'UserRound' },
            { id: 'about', label: '帮助', icon: 'CircleHelp' },
          ].map((tab) => (
            <button key={tab.id} type="button" role="tab" aria-selected={settingsTab === tab.id}
              className={settingsTab === tab.id ? 'settings-tab active' : 'settings-tab'}
              onClick={() => changeSettingsTab(tab.id)}>
              <AppIcon name={tab.icon} size={17}/>{tab.label}
            </button>
          ))}
        </div>

        {settingsTab === 'display' && <>

        <div className="settings-section ui-scale-section">
          <div className="settings-section-title">界面显示调试</div>
          <div className="ui-scale-panel">
            <div className="ui-scale-head">
              <div><strong>界面大小调试</strong><div className="settings-row-desc">实时调整整个校园墙的页面、文字、按钮和导航尺寸</div></div>
              <strong className="ui-scale-value">{Math.round(uiScale * 100)}%</strong>
            </div>
            <input className="ui-scale-slider" aria-label="界面大小调试" type="range" min="0.5" max="1" step="0.05" value={uiScale} onChange={(e) => setUiScale(e.target.value)} />
            <div className="ui-scale-presets">
              {[0.5,0.6,0.7,0.8,0.9,1].map((value) => <button key={value} type="button" className={Math.abs(uiScale-value)<0.001?'active':''} onClick={() => setUiScale(value)}>{Math.round(value*100)}%</button>)}
            </div>
            <div className="ui-scale-actions"><span>最小 50%</span><button type="button" className="btn btn-secondary" onClick={() => setUiScale(1)}>恢复默认</button><span>最大 100%</span></div>
            <div className="ui-scale-preview">实时预览：鹏山校园墙 Aa 123</div>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">界面风格</div>
          <div className="visual-style-options">
            {[
              { id: 'editorial', name: '校园刊物风', desc: '纸感底色 · 编辑式标题 · 清爽耐看', preview: 'editorial' },
              { id: 'simple', name: '极简清爽风', desc: '弱化卡片 · 轻量线条 · 信息优先', preview: 'simple' },
              { id: 'glass', name: '轻透玻璃风', desc: '多层毛玻璃 · 背景景深 · 悬浮透明面板', preview: 'glass' },
              { id: 'vibrant', name: '活力多彩风', desc: '大胆撞色 · 几何色块 · 编辑式视觉节奏', preview: 'vibrant' },
            ].map((style) => (
              <button key={style.id} type="button"
                className={'visual-style-card' + (uiStyle === style.id ? ' active' : '')}
                aria-pressed={uiStyle === style.id}
                onClick={() => setUiStyle(style.id)}>
                <span className={'visual-style-preview visual-style-preview-' + style.preview}><i></i><i></i><i></i></span>
                <span className="visual-style-copy"><strong>{style.name}</strong><small>{style.desc}</small></span>
                {uiStyle === style.id && <span className="visual-style-check"><AppIcon name="Check" size={14}/> 当前风格</span>}
              </button>
            ))}
          </div>
          <p className="settings-row-desc visual-style-note">风格仅改变视觉呈现，不影响账号、内容或导航功能；选择后立即生效并保存在本设备。</p>
        </div><div className="settings-section">
          <div className="settings-section-title">外观与体验</div>
          <button className="settings-row" onClick={toggle}>
            <span className="settings-row-icon"><AppIcon name="Moon" size={19}/></span>
            <span className="settings-row-main"><span className="settings-row-title">深色模式</span><span className="settings-row-desc">切换浅色或深色界面</span></span>
            <span className={'settings-switch' + (dark ? ' on' : '')} />
          </button>
          <button className="settings-row" onClick={toggleMotion}>
            <span className="settings-row-icon"><AppIcon name="Clapperboard" size={19}/></span>
            <span className="settings-row-main"><span className="settings-row-title">界面过渡动画</span><span className="settings-row-desc">关闭后减少界面动画效果</span></span>
            <span className={'settings-switch' + (motion ? ' on' : '')} />
          </button>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">应用主题色</div>
          <div style={{ padding: '14px 15px' }}>
            <p className="settings-row-desc" style={{ marginBottom: 12 }}>主题色会应用到导航栏、按钮和选中状态，并同步保存到账号。预选色每次 5 鹏币；HSB 自定义调色每次 10 鹏币。</p>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              <span style={{ width: 42, height: 42, borderRadius: 12, background: accent || '#0e5a6b', border: '1px solid var(--border)', flexShrink: 0 }} />
              <div><strong>当前主题色：{(accent || '#0e5a6b').toUpperCase()}</strong><div className="settings-row-desc">剩余鹏币：{themeCoins == null ? (user ? '读取中…' : '请登录') : themeCoins}</div></div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 9 }}>
              {THEME_PRESETS.map((item) => (
                <button key={item.color} type="button" disabled={themeBusy || !user} onClick={() => purchaseTheme('preset', item.color)} style={{ border: accent === item.color ? '2px solid var(--primary)' : '1px solid var(--border)', borderRadius: 10, padding: 7, background: 'var(--card)', color: 'var(--text)', minWidth: 0 }}>
                  <span style={{ display: 'block', height: 28, borderRadius: 6, background: item.color, marginBottom: 5 }} />
                  <span style={{ fontSize: 11 }}>{item.name}</span><span style={{ display: 'block', fontSize: 10, color: 'var(--text-light)' }}>5 鹏币</span>
                </button>
              ))}
            </div>
            <div style={{ marginTop: 18, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              <strong><AppIcon name="Palette" size={17}/> HSB 自定义调色</strong>
              <div style={{ height: 42, borderRadius: 10, background: customThemeColor, margin: '10px 0 14px', border: '1px solid var(--border)' }} />
              {[['色相 Hue', hue, setHue, 360], ['饱和度 Saturation', saturation, setSaturation, 100], ['明度 Brightness', brightness, setBrightness, 100]].map(([label, value, setter, max]) => (
                <label key={label} style={{ display: 'block', marginBottom: 12 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}><span>{label}</span><strong>{value}</strong></span>
                  <input type="range" min="0" max={max} value={value} onChange={(e) => setter(Number(e.target.value))} style={{ width: '100%', accentColor: customThemeColor }} />
                </label>
              ))}
              <button type="button" className="btn btn-primary btn-block" disabled={themeBusy || !user} onClick={() => purchaseTheme('custom', customThemeColor)}>{themeBusy ? '正在应用…' : '应用自定义颜色 · 10 鹏币'}</button>
              {!user && <p className="settings-row-desc" style={{ marginTop: 8 }}>登录后即可购买和同步主题色。</p>}
            </div>
          </div>
        </div>

        </>}
        {settingsTab === 'cache' && <>
        <div className="settings-section">
          <div className="settings-section-title">存储与缓存 · 选择允许保存到本机的内容</div>
          <div className="settings-cache-summary">
            <div className="settings-cache-stat"><strong>{formatBytes(cacheInfo?.totalBytes || 0)}</strong><small>当前可统计缓存占用</small></div>
            <div className="settings-cache-stat"><strong>{(cacheInfo?.queryItems || 0) + (cacheInfo?.mediaItems || 0)}</strong><small>缓存条目数量</small></div>
            <div className="settings-cache-stat"><strong>{formatBytes(cacheInfo?.queryBytes || 0)}</strong><small>帖子与资料数据</small></div>
            <div className="settings-cache-stat"><strong>{formatBytes(cacheInfo?.mediaBytes || 0)}</strong><small>图片媒体文件</small></div>
          </div>
          <div className="chat-backup-block">
            <div className="settings-section-title">聊天记录备份</div>
            <p className="settings-row-desc" style={{ margin: '4px 0 10px' }}>
              已保存 {chatHistoryCount} 条消息。换机时先导出，在新设备登录同一账号后导入。备份文件未加密，请妥善保管。
            </p>
            <div className="chat-backup-actions">
              <button type="button" className="btn btn-primary" disabled={chatBackupBusy || !user} onClick={exportChatBackup}>
                {chatBackupBusy ? '正在处理…' : '导出'}
              </button>
              <button type="button" className="btn btn-secondary" disabled={chatBackupBusy || !user} onClick={() => chatBackupInputRef.current?.click()}>
                导入 / 换机恢复
              </button>
              <input ref={chatBackupInputRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={importChatBackup} />
            </div>
          </div>
          {CACHE_ITEMS.map((item) => (
            <div className="settings-row" key={item.key}>
              <span className="settings-row-icon"><AppIcon name={item.icon} size={19}/></span>
              <span className="settings-row-main"><span className="settings-row-title">{item.title}</span><span className="settings-row-desc">{item.desc}</span></span>
              <button type="button" className={'settings-switch' + (prefs[item.key] ? ' on' : '')} aria-label={'切换' + item.title + '缓存'} aria-pressed={!!prefs[item.key]} onClick={() => toggleCache(item.key)} />
              <button type="button" className="reply-link settings-danger" disabled={busy} onClick={() => clearCategory(item.key, item.title)}>清理</button>
            </div>
          ))}
          <div style={{ padding: '12px 15px', borderTop: '1px solid var(--border)' }}>
            <p className="settings-row-desc" style={{ margin: '0 0 10px' }}>开启后，应用会在空闲时后台预取内容并保存到本机。关闭只会停止后续主动缓存，不会自动删除已有缓存。实际占用受系统存储配额限制，浏览器或系统也可能回收部分缓存。</p>
            <button type="button" className="btn btn-danger" style={{ width: '100%' }} disabled={busy} onClick={clearAll}>{busy ? '正在清理…' : '清理全部本地缓存'}</button>
            <button type="button" className="btn btn-secondary" style={{ width: '100%', marginTop: 8 }} onClick={refreshCache}><AppIcon name="RefreshCw" size={15}/> 刷新缓存占用</button>
          </div>
        </div>

        </>}
        {settingsTab === 'account' && <>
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
            <button type="button" className="btn btn-secondary" style={{ width: '100%', marginTop: 10 }} onClick={() => navigate('/login')}><AppIcon name="Plus" size={15}/> 登录 / 添加其他账号</button>
            <p className="settings-row-desc" style={{ margin: '10px 0 0' }}>快捷切换会在本设备保存登录令牌，不保存密码。请勿在他人共用的设备上启用；移除账号只清除本机快捷入口。</p>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">账号与隐私</div>
          {user && <>
            <button className="settings-row settings-action" onClick={() => navigate('/profile/' + user.uid)}><span className="settings-row-icon"><AppIcon name="Contact" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">个人资料与公开信息</span><span className="settings-row-desc">修改昵称、头像、性别、联系方式及公开范围</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/wallet')}><span className="settings-row-icon"><AppIcon name="LockKeyhole" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">支付密码与钱包</span><span className="settings-row-desc">管理支付密码、鹏币和交易记录</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/friends')}><span className="settings-row-icon"><AppIcon name="ShieldCheck" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">好友与关系</span><span className="settings-row-desc">查看好友、亲密关系和互动关系</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/notifications')}><span className="settings-row-icon"><AppIcon name="Bell" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">通知中心</span><span className="settings-row-desc">系统消息、好友请求和互动通知</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/favorites')}><span className="settings-row-icon"><AppIcon name="Star" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">我的收藏</span><span className="settings-row-desc">查看收藏的帖子</span></span><span>›</span></button>
            <button className="settings-row settings-action" onClick={() => navigate('/messages')}><span className="settings-row-icon"><AppIcon name="MessageCircle" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">私信与群聊</span><span className="settings-row-desc">进入会话列表与群聊</span></span><span>›</span></button>
            <div className="settings-row" style={{ display: 'block', padding: 14 }}>
              <div className="settings-row-title"><AppIcon name="Trash2" size={16}/> 账号注销申请</div>
              <div className="settings-row-desc" style={{ marginTop: 6 }}>上传智学网卷子图片并提交申请，经超级管理员审核同意后才会注销账号并删除相关数据。</div>
              {deletionRequests.length > 0 && <div className="deletion-status" style={{ marginTop: 10 }}>
                {deletionRequests.map((item) => <div key={item.id} className="deletion-status-item">
                  <span>申请 #{item.id} · {item.status === 'pending' ? '审核中' : item.status === 'approved' ? '已通过' : '已驳回'}</span>
                  {item.admin_note && <span className="muted"> · 理由：{item.admin_note}</span>}
                  <span className="post-time">{item.created_at}</span>
                </div>)}
              </div>}
              <button type="button" className="btn btn-danger" style={{ marginTop: 10 }} onClick={() => setShowDeletion(true)}>申请注销账号</button>
            </div>
            <button className="settings-row settings-action" onClick={signOut}><span className="settings-row-icon"><AppIcon name="LogOut" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">退出登录</span><span className="settings-row-desc">退出当前账号，不会自动删除本地缓存</span></span><span>›</span></button>
          </>}
          {!user && <button className="settings-row settings-action" onClick={() => navigate('/login')}><span className="settings-row-icon"><AppIcon name="KeyRound" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">登录 / 注册</span><span className="settings-row-desc">登录后管理个人账号</span></span><span>›</span></button>}
        </div>

        </>}
        {settingsTab === 'about' && <>
        <div className="settings-section">
          <div className="settings-section-title">帮助与关于</div>
          <button className="settings-row settings-action" onClick={() => setShowAgreement(true)}><span className="settings-row-icon"><AppIcon name="ScrollText" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">用户协议与隐私说明</span><span className="settings-row-desc">查看本地缓存、数据使用和平台规则</span></span><span>›</span></button>
          <button className="settings-row settings-action" onClick={() => navigate('/about')}><span className="settings-row-icon"><AppIcon name="School" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">关于校园墙 / 联系客服</span><span className="settings-row-desc">版本、校园介绍与问题反馈</span></span><span>›</span></button>
          <button className="settings-row settings-action" onClick={() => navigate('/apply')}><span className="settings-row-icon"><AppIcon name="Mail" size={19}/></span><span className="settings-row-main"><span className="settings-row-title">意见反馈与申请</span><span className="settings-row-desc">提交问题、建议或账号相关申请</span></span><span>›</span></button>
        </div>
        </>}
        <div className="anon-hint" style={{ textAlign: 'center', padding: '4px 0 18px' }}>鹏山校园墙 · 让校园交流更方便</div>
      </div>
      {showDeletion && <Portal><div className="modal-overlay" onClick={() => setShowDeletion(false)}>
        <div className="modal-card" onClick={(e) => e.stopPropagation()}>
          <div className="modal-title">申请注销账号</div>
          <div className="modal-sub">请上传智学网中任意一张卷子的图片，并确保卷子标题、姓名、智学号、班级号数清晰可见。提交后需超级管理员审核同意。</div>
          <div className="form-group">
            <label className="form-label">卷子图片（1-3 张）</label>
            <input type="file" accept="image/*" multiple onChange={(e) => setDeletionFiles(Array.from(e.target.files || []).slice(0, 3))} />
            {deletionFiles.length > 0 && <div className="anon-hint">已选择 {deletionFiles.length} 张图片</div>}
          </div>
          <div className="form-group">
            <label className="form-label">补充说明（可选）</label>
            <textarea className="form-textarea" value={deletionNote} onChange={(e) => setDeletionNote(e.target.value)} placeholder="可填写注销原因" />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowDeletion(false)}>取消</button>
            <button type="button" className="btn btn-danger" style={{ flex: 1 }} disabled={deletionBusy} onClick={submitDeletion}>{deletionBusy ? '提交中...' : '提交申请'}</button>
          </div>
        </div>
      </div></Portal>}
      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />
    </div>
  );
}
