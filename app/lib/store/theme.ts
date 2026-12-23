import { create } from 'zustand';
import { theme as antdTheme } from 'antd';

interface ThemeStore {
  theme: 'light' | 'dark';
  algorithm: typeof antdTheme.darkAlgorithm | typeof antdTheme.defaultAlgorithm;
  init: () => void;
  switchTheme: () => void;
}

function getStoredTheme(): ThemeStore['theme'] {
  if (typeof window === 'undefined') {
    return 'dark';
  }

  const storedTheme = window.localStorage.getItem('drivetidy-theme');

  return storedTheme === 'light' || storedTheme === 'dark' ? storedTheme : 'dark';
}

function getAlgorithm(currentTheme: ThemeStore['theme']) {
  return currentTheme === 'light'
    ? antdTheme.defaultAlgorithm
    : antdTheme.darkAlgorithm;
}

export const useTheme = create<ThemeStore>()((set) => ({
  theme: 'dark',
  algorithm: antdTheme.darkAlgorithm,
  init: () =>
    set(() => {
      const currentTheme = getStoredTheme();
      return {
        theme: currentTheme,
        algorithm: getAlgorithm(currentTheme),
      };
    }),
  switchTheme: () =>
    set((state) => {
      const nextTheme = state.theme === 'dark' ? 'light' : 'dark';

      if (typeof window !== 'undefined') {
        window.localStorage.setItem('drivetidy-theme', nextTheme);
      }

      return {
        theme: nextTheme,
        algorithm: getAlgorithm(nextTheme),
      };
    }),
}));
