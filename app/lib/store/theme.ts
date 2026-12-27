import { create } from 'zustand';
import { theme as antdTheme } from 'antd';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

interface ThemeStore {
  preference: ThemePreference;
  theme: ResolvedTheme;
  algorithm: typeof antdTheme.darkAlgorithm | typeof antdTheme.defaultAlgorithm;
  init: () => void;
  switchTheme: () => void;
  setPreference: (preference: ThemePreference) => void;
}

const PREFERENCE_KEY = 'purgepop-theme-preference';
const LEGACY_KEY = 'drivetidy-theme';

function isPreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') {
    return preference;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
    } catch {
      return 'dark';
    }
  }
  return 'dark';
}

function readPreference(): ThemePreference {
  if (typeof window === 'undefined') {
    return 'dark';
  }
  try {
    const stored = window.localStorage.getItem(PREFERENCE_KEY);
    if (isPreference(stored)) {
      return stored;
    }
    const legacy = window.localStorage.getItem(LEGACY_KEY);
    if (legacy === 'light' || legacy === 'dark') {
      return legacy;
    }
  } catch {
    // 本地存储不可用时回退到默认深色主题。
  }
  return 'dark';
}

function persistPreference(preference: ThemePreference) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(PREFERENCE_KEY, preference);
    // 兼容旧版键：供旧版本或外部读取解析后的实际主题。
    if (preference !== 'system') {
      window.localStorage.setItem(LEGACY_KEY, preference);
    }
  } catch {
    // 本地存储不可用时仅对当前会话生效。
  }
}

function getAlgorithm(theme: ResolvedTheme) {
  return theme === 'light'
    ? antdTheme.defaultAlgorithm
    : antdTheme.darkAlgorithm;
}

let mediaQuery: MediaQueryList | null = null;
let mediaHandler: ((event: MediaQueryListEvent) => void) | null = null;

export const useTheme = create<ThemeStore>()((set, get) => ({
  preference: 'dark',
  theme: 'dark',
  algorithm: antdTheme.darkAlgorithm,
  init: () => {
    const preference = readPreference();
    const theme = resolveTheme(preference);
    set({ preference, theme, algorithm: getAlgorithm(theme) });

    if (
      typeof window !== 'undefined' &&
      !mediaQuery &&
      typeof window.matchMedia === 'function'
    ) {
      try {
        mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        mediaHandler = () => {
          if (get().preference !== 'system') {
            return;
          }
          const next = resolveTheme('system');
          set({ theme: next, algorithm: getAlgorithm(next) });
        };
        if (typeof mediaQuery.addEventListener === 'function') {
          mediaQuery.addEventListener('change', mediaHandler);
        } else if (typeof mediaQuery.addListener === 'function') {
          mediaQuery.addListener(mediaHandler);
        }
      } catch {
        mediaQuery = null;
        mediaHandler = null;
      }
    }
  },
  switchTheme: () => {
    const next: ResolvedTheme = get().theme === 'dark' ? 'light' : 'dark';
    persistPreference(next);
    set({ preference: next, theme: next, algorithm: getAlgorithm(next) });
  },
  setPreference: (preference) => {
    if (!isPreference(preference)) {
      return;
    }
    const theme = resolveTheme(preference);
    persistPreference(preference);
    set({ preference, theme, algorithm: getAlgorithm(theme) });
  },
}));
