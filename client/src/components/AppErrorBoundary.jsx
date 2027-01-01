import { AppIcon } from './IconPicker.jsx';
import React from 'react';
import { clearLocalCache } from '../queryCache.js';

const RECOVERY_KEY = 'campus-wall:runtime-recovery-v1';

function safeErrorText(value) {
  return String(value || '')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [已隐藏]')
    .replace(/eyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/g, '[已隐藏凭据]')
    .slice(0, 6000);
}

export default class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '', componentStack: '' };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    const errorMessage = safeErrorText(error?.stack || error?.message || error);
    const componentStack = safeErrorText(info?.componentStack || '');
    console.error('校园墙页面渲染失败：', error, info);
    this.setState({ errorMessage, componentStack });
    this.recoverOnce();
  }

  componentDidMount() {
    // 只有成功渲染时才解除本次自动恢复标记；如果错误仍存在，避免无限刷新。
    if (!this.state.hasError) {
      try { sessionStorage.removeItem(RECOVERY_KEY); } catch {}
    }
  }

  async clearAppData() {
    try { await clearLocalCache('all'); } catch (error) {
      console.warn('清理应用数据缓存失败：', error);
    }
    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
      }
    } catch (error) {
      console.warn('注销旧 Service Worker 失败：', error);
    }
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((key) => key.startsWith('campus-wall-') || key.startsWith('szxyq-')).map((key) => caches.delete(key)));
      }
    } catch (error) {
      console.warn('清理应用缓存失败：', error);
    }
  }

  async recoverOnce() {
    try {
      if (sessionStorage.getItem(RECOVERY_KEY) === '1') return;
      sessionStorage.setItem(RECOVERY_KEY, '1');
      await this.clearAppData();
      window.location.reload();
    } catch (error) {
      console.warn('自动恢复失败：', error);
    }
  }

  retry = async () => {
    try { sessionStorage.removeItem(RECOVERY_KEY); } catch {}
    await this.clearAppData();
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <main className="page" role="alert" style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', padding: 24 }}>
          <section className="container" style={{ textAlign: 'center', maxWidth: 420 }}>
            <div style={{ fontSize: 42, marginBottom: 12 }}><AppIcon name="Wrench" size={40}/></div>
            <h2>页面加载遇到问题</h2>
            <p style={{ color: 'var(--text-light)', lineHeight: 1.7 }}>页面启动发生了组件错误。已自动尝试清除应用自己的页面数据缓存；账号、帖子和服务器数据不会被删除。</p>
            {(this.state.errorMessage || this.state.componentStack) && (
              <details style={{ margin: '12px 0', textAlign: 'left', fontSize: 12 }}>
                <summary style={{ cursor: 'pointer' }}>展开错误诊断信息</summary>
                <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 220, overflow: 'auto', padding: 10, borderRadius: 10, background: 'var(--bg-secondary)' }}>{[this.state.errorMessage, this.state.componentStack].filter(Boolean).join('\n\n')}</pre>
              </details>
            )}
            <button type="button" className="btn btn-primary btn-block" onClick={this.retry}>重新修复并加载</button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}
