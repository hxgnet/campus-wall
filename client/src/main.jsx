import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import './index.css';
import './minimal-ui.css';

// APK/WebView 中不主动注册或刷新 Service Worker，避免旧缓存与新入口脚本互相触发刷新。
// 页面仍可正常联网加载；不影响登录态及 Supabase 数据。

const rootElement = document.getElementById('root');

async function startApp() {
  try {
    if (window.__APP_UPDATE_CHECK__) {
      const shouldStart = await window.__APP_UPDATE_CHECK__;
      if (shouldStart === false) return;
    }
  } catch { /* 网络或缓存 API 不可用时仍允许页面启动 */ }

  if (!rootElement) return;
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <BrowserRouter useTransitions={false}>
        <App />
      </BrowserRouter>
    </React.StrictMode>
  );
}

startApp();
