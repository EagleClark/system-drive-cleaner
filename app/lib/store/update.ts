import { create } from 'zustand';
import {
  apiCheckForUpdate,
  apiGetUpdateState,
  apiInstallUpdate,
  apiStartUpdateDownload,
} from '../api/updater';
import { isTauriRuntime } from '../desktop';
import { getErrorMessage } from '../format';
import type {
  UpdateDownloadState,
  UpdateInfo,
  UpdateSnapshot,
} from '../types';

function emptyDownload(): UpdateDownloadState {
  return {
    status: 'idle',
    downloadedBytes: 0,
    totalBytes: 0,
    version: null,
    installerPath: null,
    message: null,
  };
}

function isTransferActive(download: UpdateDownloadState | null | undefined) {
  return download?.status === 'downloading' || download?.status === 'verifying';
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

interface UpdateStore {
  checking: boolean;
  installing: boolean;
  info: UpdateInfo | null;
  download: UpdateDownloadState | null;
  error: string | null;
  lastCheckedAt: number | null;
  dismissedVersion: string | null;
  hydrate: () => Promise<void>;
  check: (options?: { silent?: boolean }) => Promise<UpdateInfo | null>;
  install: () => Promise<void>;
  dismiss: () => void;
  reset: () => void;
}

const RESET_STATE = {
  checking: false,
  installing: false,
  info: null as UpdateInfo | null,
  download: null as UpdateDownloadState | null,
  error: null as string | null,
  lastCheckedAt: null as number | null,
  dismissedVersion: null as string | null,
};

let autoCheckAttempted = false;
let pollGeneration = 0;

async function pollDownload(
  get: () => UpdateStore,
  set: (partial: Partial<UpdateStore>) => void,
  generation: number,
): Promise<UpdateDownloadState | null> {
  for (;;) {
    if (generation !== pollGeneration) {
      return null;
    }
    const current = get().download;
    if (!isTransferActive(current)) {
      return current;
    }
    await delay(250);
    if (generation !== pollGeneration) {
      return null;
    }
    try {
      const snapshot = await apiGetUpdateState();
      if (generation !== pollGeneration) {
        return null;
      }
      set({
        info: snapshot.info ?? get().info,
        download: snapshot.download,
      });
      if (!isTransferActive(snapshot.download)) {
        return snapshot.download;
      }
    } catch (error) {
      if (generation === pollGeneration) {
        set({ error: getErrorMessage(error) });
      }
      return null;
    }
  }
}

export const useUpdate = create<UpdateStore>()((set, get) => ({
  ...RESET_STATE,
  hydrate: async () => {
    if (!isTauriRuntime()) {
      return;
    }
    try {
      const snapshot: UpdateSnapshot = await apiGetUpdateState();
      set((state) => ({
        info: snapshot.info ?? state.info,
        download: snapshot.download,
      }));
      if (isTransferActive(snapshot.download)) {
        const generation = ++pollGeneration;
        void pollDownload(get, set, generation);
      }
    } catch {
      // 页面初次挂载时无法读取更新状态不影响其他功能。
    }
  },
  check: async (options) => {
    if (!isTauriRuntime()) {
      set({ error: '浏览器演示模式无法检查更新，请使用 Windows 桌面端。' });
      return null;
    }
    const state = get();
    if (state.checking || isTransferActive(state.download)) {
      return null;
    }
    const previousVersion = state.info?.latestVersion;
    set({ checking: true, error: null });
    try {
      const info = await apiCheckForUpdate();
      set({
        info,
        checking: false,
        error: null,
        lastCheckedAt: Date.now(),
        dismissedVersion:
          info.latestVersion !== previousVersion ? null : get().dismissedVersion,
      });
      return info;
    } catch (error) {
      set({
        checking: false,
        error: options?.silent ? null : getErrorMessage(error),
      });
      return null;
    }
  },
  install: async () => {
    const state = get();
    if (state.installing || state.checking || isTransferActive(state.download)) {
      return;
    }
    if (!state.info?.hasUpdate) {
      return;
    }
    if (!state.info.downloadAvailable) {
      set({ error: '当前发布没有可自动安装的安装包，请前往发布页手动下载。' });
      return;
    }

    const alreadyReady =
      state.download?.status === 'ready' &&
      state.download.version === state.info.latestVersion;
    const generation = ++pollGeneration;
    set({
      error: null,
      installing: alreadyReady,
    });

    try {
      const snapshot = await apiStartUpdateDownload();
      if (generation !== pollGeneration) {
        return;
      }
      set({
        info: snapshot.info ?? get().info,
        download: snapshot.download,
      });

      const finished = await pollDownload(get, set, generation);
      if (generation !== pollGeneration) {
        return;
      }
      if (!finished || finished.status !== 'ready') {
        set({
          error: finished?.message ?? get().error ?? '下载更新失败，请稍后重试。',
          installing: false,
        });
        return;
      }

      set({ installing: true });
      await apiInstallUpdate();
      if (generation === pollGeneration) {
        set({ installing: false });
      }
    } catch (error) {
      if (generation === pollGeneration) {
        set({ error: getErrorMessage(error), installing: false });
      }
    }
  },
  dismiss: () => {
    const info = get().info;
    if (info?.latestVersion) {
      set({ dismissedVersion: info.latestVersion });
    }
  },
  reset: () => {
    pollGeneration += 1;
    autoCheckAttempted = false;
    set({ ...RESET_STATE, download: null });
  },
}));

/// 每次应用启动只自动检查一次；结果会保存在进程内状态与 Rust 端。
export async function autoCheckForUpdates(): Promise<void> {
  if (autoCheckAttempted || !isTauriRuntime()) {
    return;
  }
  autoCheckAttempted = true;
  const state = useUpdate.getState();
  await state.hydrate();
  const current = useUpdate.getState();
  if (
    current.info?.hasUpdate ||
    isTransferActive(current.download) ||
    current.download?.status === 'ready'
  ) {
    return;
  }
  await current.check({ silent: true });
}

export function resetUpdateStore() {
  pollGeneration += 1;
  autoCheckAttempted = false;
  useUpdate.setState({ ...RESET_STATE, download: emptyDownload() });
}
