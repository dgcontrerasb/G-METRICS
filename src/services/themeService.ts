import { useEffect, useState, useCallback } from 'react';

export type ThemeMode = 'dark' | 'light';

const THEME_STORAGE_KEY = 'gmetrics_theme_mode';
const THEME_EVENT = 'gmetrics-theme-change';

export function getStoredTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

export function applyThemeMode(mode: ThemeMode): void {
  try {
    document.documentElement.setAttribute('data-theme', mode);
    localStorage.setItem(THEME_STORAGE_KEY, mode);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', mode === 'light' ? '#f7f8fa' : '#0b0e14');
    }
    window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_EVENT, { detail: mode }));
  } catch {
    // ignore DOM/storage errors
  }
}

export function useThemeMode() {
  const [theme, setThemeState] = useState<ThemeMode>(() => getStoredTheme());

  useEffect(() => {
    const current = getStoredTheme();
    document.documentElement.setAttribute('data-theme', current);
    setThemeState(current);

    const onThemeChange = (e: Event) => {
      const detail = (e as CustomEvent<ThemeMode>).detail;
      if (detail === 'light' || detail === 'dark') {
        setThemeState(detail);
      }
    };
    window.addEventListener(THEME_EVENT, onThemeChange);
    return () => window.removeEventListener(THEME_EVENT, onThemeChange);
  }, []);

  const setTheme = useCallback((mode: ThemeMode) => {
    applyThemeMode(mode);
    setThemeState(mode);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = getStoredTheme() === 'dark' ? 'light' : 'dark';
    applyThemeMode(next);
    setThemeState(next);
  }, []);

  return { theme, isLight: theme === 'light', setTheme, toggleTheme };
}
