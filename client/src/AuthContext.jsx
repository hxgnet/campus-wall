import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from './api.js';
import { clearQueryCache } from './queryCache.js';

const AuthContext = createContext(null);

const TOKEN_KEY = 'token';
const USER_KEY = 'user_info';
const DEVICE_KEY = 'location_device_token';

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

  // 后台静默校验 / 刷新当前用户。
  // 关键：只有 401（token 确认失效）才清除登录态；
  // 网络错误 / 超时 / 5xx 一律保留本地缓存的登录态，避免「冷启动抖一下就被踢下线」。
  const refreshUser = useCallback(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const u = await api.me();
        const previous = readCachedUser();
        localStorage.setItem(USER_KEY, JSON.stringify(u));
        if (previous?.uid !== u.uid) clearQueryCache();
        setUser(u);
        return;
      } catch (err) {
        if (err && err.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
          setUser(null);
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
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    clearQueryCache();
    setUser(res.user);
    return res.user;
  };

  // 邮箱注册：Supabase 默认开启确认邮件 → 响应可能只有 {registered,message} 而无 token；
  // 若项目关闭了确认，则会直接返回 token 自动登录。
  const register = async (email, password, nickname, username, geo) => {
    const res = await api.register(email, password, nickname, username, geo);
    if (res && res.token) {
      localStorage.setItem(TOKEN_KEY, res.token);
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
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
    clearQueryCache();
    setUser(res.user);
    return res.user;
  };

  // 身份证实名注册：payload 含 username/password/nickname + 5 项实名信息 + agreement + 经纬度
  const registerIdentity = async (payload) => {
    const res = await api.registerIdentity(payload);
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    clearQueryCache();
    setUser(res.user);
    return res.user;
  };

  // 定位登录：不依赖邮箱和身份证；设备令牌用于下次免注册直接进入
  const locationLogin = async ({ latitude, longitude, nickname }) => {
    const deviceToken = localStorage.getItem(DEVICE_KEY) || '';
    const res = await api.locationLogin({ deviceToken, latitude, longitude, nickname });
    if (res.device_token) localStorage.setItem(DEVICE_KEY, res.device_token);
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    clearQueryCache();
    setUser(res.user);
    return res.user;
  };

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
    if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
    if (previous?.uid !== u?.uid) clearQueryCache();
    setUser(u);
  };

  return (
    <AuthContext.Provider value={{ user, login, register, registerIdentity, locationLogin, migratePassword, logout, deleteAccount, updateUser, refreshUser, loading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
