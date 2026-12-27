import { createContext, useContext, useState, useEffect } from 'react';
import { api } from './api.js';

const ThemeContext = createContext(null);

function mixHex(hex, target, amount) {
  const a = hex.match(/[0-9a-f]{2}/gi) || [];
  const b = target.match(/[0-9a-f]{2}/gi) || [];
  return '#' + a.map((part, i) => Math.round(parseInt(part, 16) * (1 - amount) + parseInt(b[i], 16) * amount).toString(16).padStart(2, '0')).join('');
}

function applyAccent(color) {
  const root = document.documentElement;
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) {
    root.style.removeProperty('--primary');
    root.style.removeProperty('--primary-dark');
    root.style.removeProperty('--primary-light');
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-light');
    return;
  }
  const value = color.toLowerCase();
  root.style.setProperty('--primary', value);
  root.style.setProperty('--primary-dark', mixHex(value, '#000000', 0.28));
  root.style.setProperty('--primary-light', mixHex(value, '#ffffff', 0.88));
  // 将主题色同步应用到强调色、焦点、选中态等，不再只改变少数主按钮。
  root.style.setProperty('--accent', mixHex(value, '#ffffff', 0.16));
  root.style.setProperty('--accent-light', mixHex(value, '#ffffff', 0.90));
}

export function ThemeProvider({ children }) {
  const [dark, setDark] = useState(() => localStorage.getItem('theme') === 'dark');
  const [motion, setMotion] = useState(() => localStorage.getItem('motion') !== 'off');
  const [accent, setAccentState] = useState(() => localStorage.getItem('theme-accent') || null);
  const [uiScale, setUiScaleState] = useState(() => {
    const saved = Number(localStorage.getItem('ui-scale') || 1);
    return Number.isFinite(saved) ? Math.min(1.2, Math.max(0.5, saved)) : 1;
  });

  const setUiScale = (value) => {
    const next = Math.min(1.2, Math.max(0.5, Number(value) || 1));
    setUiScaleState(next);
    localStorage.setItem('ui-scale', String(next));
  };

  const setAccent = (color) => {
    const next = color && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null;
    setAccentState(next);
    if (next) localStorage.setItem('theme-accent', next);
    else localStorage.removeItem('theme-accent');
  };

  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    document.body.classList.toggle('dark', dark);
    localStorage.setItem('theme', dark ? 'dark' : 'light');
  }, [dark]);

  const [uiStyle, setUiStyleState] = useState(() => {
    const saved = localStorage.getItem('ui-style-v2') || localStorage.getItem('ui-style') || 'editorial';
    return ['editorial', 'simple', 'glass', 'vibrant'].includes(saved) ? saved : 'editorial';
  });
  const setUiStyle = (style) => {
    const next = ['editorial', 'simple', 'glass', 'vibrant'].includes(style) ? style : 'editorial';
    setUiStyleState(next);
    localStorage.setItem('ui-style-v2', next);
    localStorage.setItem('ui-style', next);
  };

  useEffect(() => {
    document.body.classList.remove('simple-ui', 'editorial-ui', 'glass-ui', 'vibrant-ui');
    document.body.classList.add(uiStyle === 'simple' ? 'simple-ui' : uiStyle === 'glass' ? 'glass-ui' : uiStyle === 'vibrant' ? 'vibrant-ui' : 'editorial-ui');
  }, [uiStyle]);

  useEffect(() => {
    document.body.classList.toggle('reduce-motion', !motion);
    localStorage.setItem('motion', motion ? 'on' : 'off');
  }, [motion]);

  useEffect(() => { applyAccent(accent); }, [accent]);

  useEffect(() => {
    document.documentElement.style.setProperty('--ui-scale', String(uiScale));
  }, [uiScale]);

  // 读取账号云端主题色，让用户在其他设备登录后无需先进入设置页即可同步外观。
  useEffect(() => {
    let active = true;
    api.getTheme().then((result) => {
      if (!active) return;
      const color = result.color && /^#[0-9a-f]{6}$/i.test(result.color) ? result.color.toLowerCase() : null;
      setAccentState(color);
      if (color) localStorage.setItem('theme-accent', color);
      else localStorage.removeItem('theme-accent');
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  return (
    <ThemeContext.Provider value={{ dark, toggle: () => setDark((d) => !d), motion, toggleMotion: () => setMotion((m) => !m), accent, setAccent, uiScale, setUiScale, uiStyle, setUiStyle }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
