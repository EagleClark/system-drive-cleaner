import { create } from 'zustand';

interface UiStore {
  collapsed: boolean;
  autoCollapsed: boolean;
  /** 窗口宽度跨过断点时由布局自动折叠或展开。 */
  setAutoCollapsed: (collapsed: boolean) => void;
  toggleSider: () => void;
}

export const useUi = create<UiStore>()((set, get) => ({
  collapsed: false,
  autoCollapsed: false,
  setAutoCollapsed: (collapsed) => set({ collapsed, autoCollapsed: collapsed }),
  toggleSider: () => set({ collapsed: !get().collapsed }),
}));
