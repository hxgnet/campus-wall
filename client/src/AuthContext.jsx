import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from './api.js';
import { clearQueryCache } from './queryCache.js';

const AuthContext = createContext(null);

const TOKEN_KEY = 'token';
const USER_KEY = 'user_info';
const ACCOUNTS_KEY = 'campus-wall:saved-accounts:v1';
function readSavedAccounts() { try { const v = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
function rememberAccount(token, user) { if (!token || !user?.uid) return readSavedAccounts(); const list = readSavedAccounts().filter(x => String(x.uid) !== String(user.uid)); list.unshift({ uid:user.uid, nickname:user.nickname || user.username || '校园墙用户', username:user.username || '', avatar:user.avatar || '', token, savedAt:Date.now() }); const next=list.slice(0,10); localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(next)); return next; }

// 从本地缓存恢复用户：APP 重启后先立即渲染缓存，不依赖网络，避免「每次进都要重新登录」的观感
function readCachedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => (localStorage.getItem(TOKEN_KEY) ? readCachedUser() : null));
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [accounts, setAccounts] = useState(readSavedAccounts);

  // 后台静默校验 / 刷新当前用户。
  // 关键：只有 401（token 确认失效）才清除登录态；
  // 网络错误 / 超时 / 5xx 一律保留本地缓存的登录态，避免「冷启动抖一下就被踢下线」。
  const refreshUser = useCallback(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const u = await api.me();
        const previous = readCachedUser();
        localStorage.setItem(USER_KEY, JSON.stringify(u));
        setAccounts(rememberAccount(localStorage.getItem(TOKEN_KEY), u));
        if (previous?.uid !== u.uid) clearQueryCache();
        setUser(u);
        return;
      } catch (err) {
        if (err && err.status === 401) {
          // /auth/me 的单次 401 不足以证明本地会话凭据已损坏：
          // Worker 多实例切换/部署切换期间可能短暂命中不同运行实例。
          // 保留 token 与缓存用户，让后续受保护请求给出真实鉴权结果；
          // 只有用户主动退出或明确重新登录时才替换凭据。
          setUser(readCachedUser());
          return;
        }
        // 非 401：首次失败等 1.5s 重试一次（兼容 Worker 冷启动 / 弱网），仍失败则保留缓存
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        return;
      }
    }
  }, []);

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      setLoading(false);
      return;
    }
    // 已有缓存用户：立即放行渲染，后台静默刷新最新资料
    if (readCachedUser()) setLoading(false);
    refreshUser().finally(() => setLoading(false));
  }, [refreshUser]);

  const login = async (email, password) => {
    const res = await api.login(email, password);
    localStorage.setItem(TOKEN_KEY, res.token);
    // 登录后立即读取服务器端实名可恢复状态，避免旧缓存把需要恢复的账号放行。
    const freshUser = await api.me().catch(() => res.user);
    localStorage.setItem(USER_KEY, JSON.stringify(freshUser));
    setAccounts(rememberAccount(res.token, freshUser));
    clearQueryCache();
    setUser(freshUser);
    return freshUser;
  };

  // 邮箱注册：Supabase 默认开启确认邮件 → 响应可能只有 {registered,message} 而无 token；
  // 若项目关闭了确认，则会直接返回 token 自动登录。
  const register = async (email, password, nickname, username, geo) => {
    const res = await api.register(email, password, nickname, username, geo);
    if (res && res.token) {
      localStorage.setItem(TOKEN_KEY, res.token);
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
      setAccounts(rememberAccount(res.token, res.user));
      clearQueryCache();
      setUser(res.user);
    }
    return res;
  };

  // 老邮箱用户迁移：设置新密码完成 Supabase 建号关联，换回正常会话
  const migratePassword = async (newPassword) => {
    const res = await api.migratePassword(newPassword);
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    setAccounts(rememberAccount(res.token, res.user));
    clearQueryCache();
    setUser(res.user);
    return res.user;
  };

  // 身份证实名注册：payload 含 username/password/nickname + 5 项实名信息 + agreement + 经纬度
  const registerIdentity = async (payload) => {
    const res = await api.registerIdentity(payload);
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    setAccounts(rememberAccount(res.token, res.user));
    clearQueryCache();
    setUser(res.user);
    return res.user;
  };

  // 定位注册：定位仅用于注册，账号使用用户名+密码，之后只能用用户名登录
  const registerLocation = async (payload) => {
    const res = await api.registerLocation(payload);
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    rememberAccount(res.token, res.user);
    clearQueryCache();
    setUser(res.user);
    return res.user;
  };

  const switchAccount = async (uid) => {
    const target = readSavedAccounts().find(x => String(x.uid) === String(uid));
    if (!target?.token) throw new Error('该账号登录凭据不存在，请重新登录');
    const previousToken = localStorage.getItem(TOKEN_KEY);
    const previousUser = readCachedUser();
    setSwitching(true);
    localStorage.setItem(TOKEN_KEY, target.token);
    clearQueryCache();
    try {
      // 切换期间不写入不完整的临时用户对象；验证弹窗等待服务器返回完整资料。
      const fresh = await api.me();
      localStorage.setItem(USER_KEY, JSON.stringify(fresh));
      setAccounts(rememberAccount(target.token, fresh));
      setUser(fresh);
      return fresh;
    } catch (err) {
      if (err?.status === 401) {
        const next = readSavedAccounts().filter(x => String(x.uid) !== String(uid));
        localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(next));
        setAccounts(next);
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        setUser(null);
      } else {
        // 网络故障时恢复切换前的会话，避免停留在半切换状态。
        if (previousToken) localStorage.setItem(TOKEN_KEY, previousToken);
        else localStorage.removeItem(TOKEN_KEY);
        if (previousUser) localStorage.setItem(USER_KEY, JSON.stringify(previousUser));
        else localStorage.removeItem(USER_KEY);
        setUser(previousUser);
      }
      throw err;
    } finally {
      setSwitching(false);
    }
  };
  const removeSavedAccount = (uid) => { const next=readSavedAccounts().filter(x => String(x.uid) !== String(uid)); localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(next)); setAccounts(next); };


  const logout = () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    clearQueryCache();
    setUser(null);
  };

  const deleteAccount = async () => {
    await api.deleteAccount();
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    clearQueryCache();
    setUser(null);
  };

  const updateUser = (u) => {
    const previous = readCachedUser();
    if (u) { localStorage.setItem(USER_KEY, JSON.stringify(u)); setAccounts(rememberAccount(localStorage.getItem(TOKEN_KEY), u)); }
    if (previous?.uid !== u?.uid) clearQueryCache();
    setUser(u);
  };

  return (
    <AuthContext.Provider value={{ user, accounts, login, register, registerIdentity, registerLocation, migratePassword, logout, deleteAccount, updateUser, refreshUser, switchAccount, removeSavedAccount, getSavedAccounts: readSavedAccounts, loading, switching }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
