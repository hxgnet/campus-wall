import { Routes, Route, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { AuthProvider, useAuth } from './AuthContext.jsx';
import { api } from './api.js';
import { migrateLegacyChatCache } from './chatHistory.js';
import { ThemeProvider } from './ThemeContext.jsx';
import Header from './components/Header.jsx';
import BottomNav from './components/BottomNav.jsx';
import BindEmailGate from './components/BindEmailGate.jsx';
import AvatarSetupGate from './components/AvatarSetupGate.jsx';
// Avatar onboarding gate keeps new and legacy accounts from using the app without an avatar.
import ResetPasswordGate from './components/ResetPasswordGate.jsx';
import { AppDialogHost } from './components/AppDialog.jsx';
import AppErrorBoundary from './components/AppErrorBoundary.jsx';
// 所有路由页面在应用启动时一次性加载，避免页面跳转时再请求懒加载 chunk。
// 这是有意的稳定性取舍：启动包会更大，但页面切换不再依赖运行时动态分包加载。
import CreatePost from './pages/CreatePost.jsx';
import Feed from './pages/Feed.jsx';
import Login from './pages/Login.jsx';
import Search from './pages/Search.jsx';
import PostDetail from './pages/PostDetail.jsx';
import Admin from './pages/Admin.jsx';
import Profile from './pages/Profile.jsx';
import Notifications from './pages/Notifications.jsx';
import Favorites from './pages/Favorites.jsx';
import Messages from './pages/Messages.jsx';
import MessagesHub from './pages/MessagesHub.jsx';
import Friends from './pages/Friends.jsx';
import GroupChat from './pages/GroupChat.jsx';
import Apply from './pages/Apply.jsx';
import Activities from './pages/Activities.jsx';
import Store from './pages/Store.jsx';
import About from './pages/About.jsx';
import Settings from './pages/Settings.jsx';
import Wallet from './pages/Wallet.jsx';
import Withdraw from './pages/Withdraw.jsx';
import Nearby from './pages/Nearby.jsx';
import { prefetchAppData } from './prefetch.js';

async function clearAppRuntimeCaches() {
  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
  } catch { /* continue with cache cleanup */ }
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch { /* cache storage may be unavailable in some WebViews */ }
}

function BackButtonGuard() {
  const location = useLocation();

  useEffect(() => {
    window.__campusWallCurrentUrl = location.pathname + location.search + location.hash;

    const ua = navigator.userAgent || '';
    const isAndroidWebView = /Android/i.test(ua) &&
      (ua.includes('; wv') || ua.includes('Version/4.0') || /WebIntoApp/i.test(ua) ||
       !!window.Android || !!window.android || !!window.WebIntoApp || !!window.webIntoApp);
    if (!isAndroidWebView) return;

    // 首页始终保留一个同地址历史哨兵；系统返回时不会直接离开 APP。
    // 其他路由不插入哨兵，确保 React Router 能正常逐级返回。
    if (location.pathname === '/' && !window.history.state?.__campusWallBackGuard) {
      try {
        window.history.pushState({ __campusWallBackGuard: true }, '', window.location.href);
      } catch { /* continue if the host restricts history */ }
    }
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    const ua = navigator.userAgent || '';
    const isAndroidWebView = /Android/i.test(ua) &&
      (ua.includes('; wv') || ua.includes('Version/4.0') || /WebIntoApp/i.test(ua) ||
       !!window.Android || !!window.android || !!window.WebIntoApp || !!window.webIntoApp);
    if (!isAndroidWebView) return undefined;

    let lastBackAt = 0;
    let exitRequested = false;

    const requestAppExit = () => {
      if (exitRequested) return;
      exitRequested = true;
      let nativeExitCalled = false;
      const nativeExitMethods = [
        [window.Android, window.Android?.exitApp],
        [window.android, window.android?.exitApp],
        [window.WebIntoApp, window.WebIntoApp?.exitApp],
        [window.webIntoApp, window.webIntoApp?.exitApp],
        [navigator.app, navigator.app?.exitApp],
        [window.Capacitor?.Plugins?.App, window.Capacitor?.Plugins?.App?.exitApp],
        [window.Capacitor?.App, window.Capacitor?.App?.exitApp]
      ];
      for (const [owner, method] of nativeExitMethods) {
        if (typeof method !== 'function') continue;
        try {
          method.call(owner);
          nativeExitCalled = true;
          break;
        } catch { /* try another host bridge */ }
      }
      if (!nativeExitCalled) {
        try { window.close(); } catch { /* embedded browsers may block close */ }
      }
      window.setTimeout(() => { exitRequested = false; }, 400);
    };

    const onPopState = () => {
      // 只在首页连续按两次系统返回时尝试退出。
      // 不阻止、不截断 popstate：React Router 必须先正常处理应用内的返回导航。
      const previousUrl = window.__campusWallCurrentUrl || '/';
      const previousPath = String(previousUrl).split(/[?#]/, 1)[0] || '/';
      const targetPath = window.location.pathname;

      if (previousPath !== '/' || targetPath !== '/') {
        lastBackAt = 0;
        return;
      }

      // 在首页恢复一个同地址哨兵，避免单次返回离开校园墙页面。
      try {
        window.history.pushState({ __campusWallBackGuard: true }, '', window.location.href);
      } catch { /* continue if the host restricts history */ }

      const now = Date.now();
      if (now - lastBackAt <= 2000) {
        lastBackAt = 0;
        requestAppExit();
      } else {
        lastBackAt = now;
      }
    };

    // BrowserRouter 的 popstate 监听保持完整；这里仅监听，不使用捕获拦截。
    window.addEventListener('popstate', onPopState);
    try {
      if (!window.history.state?.__campusWallBackGuard) {
        window.history.pushState({ __campusWallBackGuard: true }, '', window.location.href);
      }
    } catch { /* continue if the host restricts history */ }

    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  return null;
}

function PresencePulse() {
  const { user } = useAuth();
  useEffect(() => {
    if (!user?.uid) return undefined;
    const key = 'campus-wall:presence-device:' + String(user.uid);
    let deviceId = '';
    try {
      deviceId = localStorage.getItem(key) || '';
      if (!deviceId) {
        deviceId = globalThis.crypto?.randomUUID?.() || (Date.now().toString(36) + Math.random().toString(36).slice(2));
        localStorage.setItem(key, deviceId);
      }
    } catch {
      deviceId = Date.now().toString(36) + Math.random().toString(36).slice(2);
    }
    migrateLegacyChatCache(user.uid).catch(() => {});
    const heartbeat = () => {
      if (document.visibilityState === 'visible') api.heartbeatPresence(deviceId).catch(() => {});
    };
    heartbeat();
    const timer = setInterval(heartbeat, 45000);
    document.addEventListener('visibilitychange', heartbeat);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', heartbeat);
    };
  }, [user?.uid]);
  return null;
}

export default function App() {
  // 版本检测：WebIntoApp 打包的 APP 打开后若线上已更新，自动刷新。
  // 策略：比对构建期注入的 __APP_VERSION__（与 index.html 启动检测共用同一信号），
  // 不一致就强制重载。启动时的首轮检测由 index.html 内联脚本完成（更早），
  // 这里负责 APP 长时间开着、从后台切回前台时的运行时检测。
  const checkUpdate = async () => {
    try {
      const html = await fetch(`/?_t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.text());
      const m = html.match(/window\.__APP_VERSION__\s*=\s*["']([^"']+)["']/);
      const remote = m ? m[1] : null;
      const current = window.__APP_VERSION__;
      if (!remote || !current || remote === current) return;
      // 拍照 / 录像 / 录音 / 选文件或正在输入时绝不清空页面：
      // 否则从系统相机返回的瞬间触发刷新，会把刚拍好的文件直接丢掉。
      if (window.__appBusy) return;
      const p = window.location.pathname;
      if (p === '/create' || p === '/login' || p === '/apply' || p.startsWith('/messages') || p.startsWith('/groups')) return;
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
      // 两分钟内最多自动刷新一次，避免版本号异常时反复刷新
      try {
        const last = Number(sessionStorage.getItem('__last_auto_reload__') || 0);
        if (Date.now() - last < 120000) return;
        sessionStorage.setItem('__last_auto_reload__', String(Date.now()));
      } catch { /* sessionStorage 不可用时忽略 */ }
      await clearAppRuntimeCaches();
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('__app_refresh', remote);
      window.location.replace(nextUrl.toString());
    } catch { /* 忽略网络异常 */ }
  };

  useEffect(() => {
    checkUpdate();
    // 从后台切回前台时立即检查更新
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkUpdate();
    };
    document.addEventListener('visibilitychange', onVisible);
    // 兜底：每 5 分钟检查一次
    const timer = setInterval(checkUpdate, 5 * 60 * 1000);
    // 空闲时预缓存首页与常用页面，提升切换流畅度
    prefetchAppData();
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, []);

  return (
    <AppErrorBoundary>
    <ThemeProvider>
      <AuthProvider>
        <BackButtonGuard />
        <PresencePulse />
        <div className="app-frame">
        <Header />
        <main className="app-main">
        <AppErrorBoundary>
        <Routes>
          <Route path="/" element={<Feed />} />
          <Route path="/search" element={<Search />} />
          <Route path="/post/:id" element={<PostDetail />} />
          <Route path="/create" element={<CreatePost />} />
          <Route path="/login" element={<Login />} />
          <Route path="/profile/:id" element={<Profile />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/messages" element={<MessagesHub />} />
          <Route path="/friends" element={<Friends />} />
          <Route path="/nearby" element={<Nearby />} />
          <Route path="/messages/:uid" element={<Messages />} />
          <Route path="/groups/:id" element={<GroupChat />} />
          <Route path="/favorites" element={<Favorites />} />
          <Route path="/activities" element={<Activities />} />
          <Route path="/store" element={<Store />} />
          <Route path="/about" element={<About />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/wallet" element={<Wallet />} />
          <Route path="/pay" element={<Wallet />} />
          <Route path="/withdraw" element={<Withdraw />} />
          <Route path="/apply" element={<Apply />} />
          <Route path="/admin" element={<Admin />} />
        </Routes>
        </AppErrorBoundary>
        </main>
        </div>
        <BottomNav />
        {/* 旧邮箱用户：登录后强制设置新密码迁移到 Supabase Auth，覆盖全站 */}
        <ResetPasswordGate />
        {/* 已登录但未绑定邮箱的老用户：强制弹出绑定遮罩，覆盖全站 */}
        <BindEmailGate />
        <AvatarSetupGate />
        <AppDialogHost />
      </AuthProvider>
    </ThemeProvider>
    </AppErrorBoundary>
  );
}
