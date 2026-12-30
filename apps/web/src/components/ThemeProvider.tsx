'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type ThemeChoice = 'light' | 'dark' | 'system';

const ThemeContext = createContext<{
  theme: ThemeChoice;
  setTheme: (theme: ThemeChoice) => void;
} | null>(null);

function readThemeCookie(): ThemeChoice {
  if (typeof document === 'undefined') return 'system';
  const match = document.cookie.match(/(?:^|; )scaleos-theme=(light|dark|system)/);
  return match?.[1] === 'light' || match?.[1] === 'dark' || match?.[1] === 'system'
    ? match[1]
    : 'system';
}

function applyTheme(theme: ThemeChoice) {
  const dark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeChoice>('system');

  useEffect(() => {
    const next = readThemeCookie();
    applyTheme(next);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (readThemeCookie() === 'system') applyTheme('system');
    };
    media.addEventListener('change', onChange);
    const timer = window.setTimeout(() => setThemeState(next), 0);
    return () => {
      media.removeEventListener('change', onChange);
      window.clearTimeout(timer);
    };
  }, []);

  const value = useMemo(
    () => ({
      theme,
      setTheme: (next: ThemeChoice) => {
        document.cookie = `scaleos-theme=${next}; path=/; max-age=31536000; samesite=lax`;
        setThemeState(next);
        applyTheme(next);
      },
    }),
    [theme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('ThemeProvider is missing');
  return value;
}
