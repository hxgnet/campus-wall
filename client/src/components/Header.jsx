import { NavLink } from 'react-router-dom';
import { useEffect, useRef } from 'react';
import BrandMark from './BrandMark.jsx';

export default function Header() {
  const headerRef = useRef(null);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const sync = () => document.documentElement.style.setProperty('--header-h', `${el.offsetHeight}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <header className="header" ref={headerRef}>
      <div className="container header-inner">
        <NavLink to="/" className="logo">
          <BrandMark />
          <span className="logo-text">
            <span className="logo-title">鹏山校园墙</span>
            <span className="logo-sub">石狮市鹏山实验学校</span>
          </span>
        </NavLink>
        <nav className="nav-links">
          <div className="nav-inner">
            <NavLink to="/pages">📄 我的页面</NavLink>
            <NavLink to="/about">校园介绍</NavLink>
            <NavLink to="/nearby">📍 附近的人</NavLink>
            <NavLink to="/settings">⚙️ 设置</NavLink>
          </div>
        </nav>
      </div>
    </header>
  );
}
