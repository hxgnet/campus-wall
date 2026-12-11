import { createContext, useContext, useState, useEffect } from 'react';

const ThemeContext = createContext(null);
const DEFAULT_PRIMARY = '#0e5a6b';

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
    return;
  }
  const value = color.toLowerCase();
  root.style.setProperty('--primary', value);
  root.style.setProperty('--primary-dark', mixHex(value, '#000000', 0.28));
  root.style.setProperty('--primary-light', mixHex(value, '#ffffff', 0.88));
}

export function ThemeProvider({ children }) {
  const [dark, setDark] = useState(() => localStorage.getItem('theme') === 'dark');
  const [motion, setMotion] = useState(() => localStorage.getItem('motion') !== 'off');
  const [accent, setAccentState] = useState(() => localStorage.getItem('theme-accent') || null);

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

  useEffect(() => {
    document.body.classList.toggle('reduce-motion', !motion);
    localStorage.setItem('motion', motion ? 'on' : 'off');
  }, [motion]);

  useEffect(() => { applyAccent(accent); }, [accent]);

  return (
    <ThemeContext.Provider value={{ dark, toggle: () => setDark((d) => !d), motion, toggleMotion: () => setMotion((m) => !m), accent, setAccent }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
