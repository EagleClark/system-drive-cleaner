import { create } from 'zustand';

const STORAGE_KEY = 'purgepop-ui-v1';

interface UiStore {
  collapsed: boolean;
  autoCollapsed: boolean;
  /** 用户最近一次手动选择的侧栏状态（与本机存储保持一致）。 */
  userCollapsed: boolean;
  /** 启动时从本机恢复用户上次手动选择的侧栏状态。 */
  init: () => void;
  /** 窗口宽度跨过断点时由布局自动折叠或展开。 */
  setAutoCollapsed: (collapsed: boolean) => void;
  toggleSider: () => void;
}

function readCollapsedPreference(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return false;
    }
    const parsed = JSON.parse(raw) as { collapsed?: unknown };
    return parsed.collapsed === true;
  } catch {
    return false;
  }
}

function persistCollapsed(collapsed: boolean) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ collapsed }));
  } catch {
    // 本地存储不可用时仅影响当前会话。
  }
}

export const useUi = create<UiStore>()((set, get) => ({
  collapsed: false,
  autoCollapsed: false,
  userCollapsed: false,
  init: () => {
    const userCollapsed = readCollapsedPreference();
    set({ collapsed: userCollapsed, userCollapsed });
  },
  // 进入窄视口时自动折叠；回到宽视口时恢复用户上次的手动选择，
  // 而不是无条件展开（否则手动收起的侧栏会被断点回调重新展开）。
  setAutoCollapsed: (autoCollapsed) =>
    set((state) => ({
      autoCollapsed,
      collapsed: autoCollapsed ? true : state.userCollapsed,
    })),
  toggleSider: () => {
    const collapsed = !get().collapsed;
    persistCollapsed(collapsed);
    set({ collapsed, userCollapsed: collapsed });
  },
}));
