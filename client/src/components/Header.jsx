import { NavLink } from 'react-router-dom';
import { useTheme } from '../ThemeContext.jsx';
import { useEffect, useRef } from 'react';
import BrandMark from './BrandMark.jsx';

export default function Header() {
  const { dark, toggle, motion, toggleMotion } = useTheme();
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
            <NavLink to="/about">校园介绍</NavLink>
            <button className="theme-toggle" onClick={toggleMotion} aria-label="切换过渡动画" title={motion ? '关闭过渡动画' : '开启过渡动画'}>{motion ? '🎬' : '⏸️'}</button>
            <button className="theme-toggle" onClick={toggle} aria-label="切换主题">{dark ? '☀️' : '🌙'}</button>
          </div>
        </nav>
      </div>
    </header>
  );
}
