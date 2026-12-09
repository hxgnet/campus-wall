import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import './index.css';
import { getCachePreferences } from './queryCache.js';

// APK/WebView 中禁用 Service Worker 对 JS/CSS 的旧缓存，并主动检查 SW 更新。
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      await registration.update().catch(() => {});
      await navigator.serviceWorker.ready;
      navigator.serviceWorker.controller?.postMessage({
        type: 'SET_CACHE_PREFS',
        media: getCachePreferences().media,
      });
    } catch { /* 不支持或网络异常时继续正常加载应用 */ }
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
