import { create } from 'zustand';
import type { CleanTransport } from '../types';

export const AUTO_SCAN_DAY_OPTIONS = [0, 1, 7, 30] as const;

interface SettingsStore {
  initialized: boolean;
  /** 默认清理方式：默认移入回收站，永久删除需要用户主动选择并再次确认。 */
  cleanMode: CleanTransport;
  /** 自动扫描间隔（天）；0 表示从不自动扫描。 */
  autoScanDays: number;
  init: () => void;
  setCleanMode: (mode: CleanTransport) => void;
  setAutoScanDays: (days: number) => void;
}

const STORAGE_KEY = 'purgepop-settings-v1';
const DEFAULTS = {
  cleanMode: 'recycle' as CleanTransport,
  autoScanDays: 7,
};

export function isCleanTransport(value: unknown): value is CleanTransport {
  return value === 'recycle' || value === 'permanent';
}

function normalizeAutoScanDays(value: unknown): number {
  return typeof value === 'number' &&
    (AUTO_SCAN_DAY_OPTIONS as readonly number[]).includes(value)
    ? value
    : DEFAULTS.autoScanDays;
}

function readSettings(): { cleanMode: CleanTransport; autoScanDays: number } {
  if (typeof window === 'undefined') {
    return { ...DEFAULTS };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULTS };
    }
    const parsed = JSON.parse(raw) as {
      cleanMode?: unknown;
      autoScanDays?: unknown;
    };
    return {
      cleanMode: isCleanTransport(parsed.cleanMode)
        ? parsed.cleanMode
        : DEFAULTS.cleanMode,
      autoScanDays: normalizeAutoScanDays(parsed.autoScanDays),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function persist(settings: { cleanMode: CleanTransport; autoScanDays: number }) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 本地存储不可用时仅对当前会话生效。
  }
}

export const useSettings = create<SettingsStore>()((set, get) => ({
  initialized: false,
  ...DEFAULTS,
  init: () => {
    set({ ...readSettings(), initialized: true });
  },
  setCleanMode: (mode) => {
    if (!isCleanTransport(mode)) {
      return;
    }
    const next = { cleanMode: mode, autoScanDays: get().autoScanDays };
    persist(next);
    set({ cleanMode: mode });
  },
  setAutoScanDays: (days) => {
    const next = normalizeAutoScanDays(days);
    persist({ cleanMode: get().cleanMode, autoScanDays: next });
    set({ autoScanDays: next });
  },
}));

export function resetSettingsStore() {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 忽略本地存储不可用。
    }
  }
  useSettings.setState({ initialized: false, ...DEFAULTS });
}
