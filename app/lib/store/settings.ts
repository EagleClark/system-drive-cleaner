import { create } from 'zustand';
import type { CleanTransport } from '../types';

export const AUTO_SCAN_DAY_OPTIONS = [0, 1, 7, 30] as const;
export const LARGE_FILE_THRESHOLD_MIN_MB = 50;
export const LARGE_FILE_THRESHOLD_MAX_MB = 10240;
export const LARGE_FILE_THRESHOLD_DEFAULT_MB = 500;

interface SettingsStore {
  initialized: boolean;
  /** 默认清理方式：默认移入回收站，永久删除需要用户主动选择并再次确认。 */
  cleanMode: CleanTransport;
  /** 自动扫描间隔（天）；0 表示从不自动扫描。 */
  autoScanDays: number;
  /** 大文件阈值（MB）；用户目录中大于等于该大小的文件会进入大文件列表。 */
  largeFileThresholdMb: number;
  /** 启动时自动检查 GitHub Releases 更新。 */
  autoCheckUpdates: boolean;
  init: () => void;
  setCleanMode: (mode: CleanTransport) => void;
  setAutoScanDays: (days: number) => void;
  setLargeFileThresholdMb: (megabytes: number) => void;
  setAutoCheckUpdates: (enabled: boolean) => void;
}

const STORAGE_KEY = 'purgepop-settings-v1';
const DEFAULTS = {
  cleanMode: 'recycle' as CleanTransport,
  autoScanDays: 7,
  largeFileThresholdMb: LARGE_FILE_THRESHOLD_DEFAULT_MB,
  autoCheckUpdates: true,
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

export function normalizeLargeFileThresholdMb(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULTS.largeFileThresholdMb;
  }
  const rounded = Math.round(value);
  return Math.min(
    LARGE_FILE_THRESHOLD_MAX_MB,
    Math.max(LARGE_FILE_THRESHOLD_MIN_MB, rounded),
  );
}

function readSettings(): {
  cleanMode: CleanTransport;
  autoScanDays: number;
  largeFileThresholdMb: number;
  autoCheckUpdates: boolean;
} {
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
      largeFileThresholdMb?: unknown;
      autoCheckUpdates?: unknown;
    };
    return {
      cleanMode: isCleanTransport(parsed.cleanMode)
        ? parsed.cleanMode
        : DEFAULTS.cleanMode,
      autoScanDays: normalizeAutoScanDays(parsed.autoScanDays),
      largeFileThresholdMb: normalizeLargeFileThresholdMb(
        parsed.largeFileThresholdMb,
      ),
      autoCheckUpdates:
        typeof parsed.autoCheckUpdates === 'boolean'
          ? parsed.autoCheckUpdates
          : DEFAULTS.autoCheckUpdates,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

interface PersistedSettings {
  cleanMode: CleanTransport;
  autoScanDays: number;
  largeFileThresholdMb: number;
  autoCheckUpdates: boolean;
}

function persist(settings: PersistedSettings) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 本地存储不可用时仅对当前会话生效。
  }
}

function currentSettings(state: SettingsStore): PersistedSettings {
  return {
    cleanMode: state.cleanMode,
    autoScanDays: state.autoScanDays,
    largeFileThresholdMb: state.largeFileThresholdMb,
    autoCheckUpdates: state.autoCheckUpdates,
  };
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
    set({ cleanMode: mode });
    persist(currentSettings(get()));
  },
  setAutoScanDays: (days) => {
    const next = normalizeAutoScanDays(days);
    set({ autoScanDays: next });
    persist(currentSettings(get()));
  },
  setLargeFileThresholdMb: (megabytes) => {
    const next = normalizeLargeFileThresholdMb(megabytes);
    set({ largeFileThresholdMb: next });
    persist(currentSettings(get()));
  },
  setAutoCheckUpdates: (enabled) => {
    if (typeof enabled !== 'boolean') {
      return;
    }
    set({ autoCheckUpdates: enabled });
    persist(currentSettings(get()));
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
