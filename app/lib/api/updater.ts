import { isTauriRuntime } from '../desktop';
import type { UpdateInfo, UpdateSnapshot } from '../types';

async function invokeDesktop<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

function desktopOnly(): never {
  throw new Error('浏览器演示模式无法检查或安装更新，请使用 Windows 桌面端。');
}

export async function apiCheckForUpdate(): Promise<UpdateInfo> {
  if (!isTauriRuntime()) {
    return desktopOnly();
  }
  return invokeDesktop<UpdateInfo>('check_for_update');
}

export async function apiGetUpdateState(): Promise<UpdateSnapshot> {
  if (!isTauriRuntime()) {
    return {
      info: null,
      download: {
        status: 'idle',
        downloadedBytes: 0,
        totalBytes: 0,
        version: null,
        installerPath: null,
        message: null,
      },
    };
  }
  return invokeDesktop<UpdateSnapshot>('get_update_state');
}

export async function apiStartUpdateDownload(): Promise<UpdateSnapshot> {
  if (!isTauriRuntime()) {
    return desktopOnly();
  }
  return invokeDesktop<UpdateSnapshot>('start_update_download');
}

export async function apiInstallUpdate(): Promise<void> {
  if (!isTauriRuntime()) {
    return desktopOnly();
  }
  await invokeDesktop<void>('install_update');
}
