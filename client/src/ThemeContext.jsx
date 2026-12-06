import { createContext, useContext, useState, useEffect } from 'react';

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const [dark, setDark] = useState(() => localStorage.getItem('theme') === 'dark');
  // 过渡动画开关：默认开启，用户可在顶栏关闭，偏好保存在本地
  const [motion, setMotion] = useState(() => localStorage.getItem('motion') !== 'off');

  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    document.body.classList.toggle('dark', dark);
    localStorage.setItem('theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    document.body.classList.toggle('reduce-motion', !motion);
    localStorage.setItem('motion', motion ? 'on' : 'off');
  }, [motion]);

  return (
    <ThemeContext.Provider value={{ dark, toggle: () => setDark((d) => !d), motion, toggleMotion: () => setMotion((m) => !m) }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
