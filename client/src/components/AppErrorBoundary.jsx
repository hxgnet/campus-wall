import React from 'react';

export default class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error('校园墙页面渲染失败：', error, info);
  }

  retry = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((key) => key.startsWith('campus-wall-shell-')).map((key) => caches.delete(key)));
      }
    } catch (error) {
      console.warn('清理旧页面缓存失败：', error);
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <main className="page" role="alert" style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', padding: 24 }}>
          <section className="container" style={{ textAlign: 'center', maxWidth: 420 }}>
            <div style={{ fontSize: 42, marginBottom: 12 }}>🛠️</div>
            <h2>页面加载遇到问题</h2>
            <p style={{ color: 'var(--text-light)', lineHeight: 1.7 }}>页面组件可能未能正确加载。可以清理旧页面缓存后重新打开，账号数据不会因此删除。</p>
            <button type="button" className="btn btn-primary btn-block" onClick={this.retry}>清理缓存并重新加载</button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}
