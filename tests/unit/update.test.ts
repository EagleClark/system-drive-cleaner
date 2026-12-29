import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateInfo, UpdateSnapshot } from '@/app/lib/types';

const updaterApi = vi.hoisted(() => ({
  apiCheckForUpdate: vi.fn(),
  apiGetUpdateState: vi.fn(),
  apiInstallUpdate: vi.fn(),
  apiStartUpdateDownload: vi.fn(),
}));

vi.mock('@/app/lib/desktop', () => ({
  isTauriRuntime: () => true,
}));

vi.mock('@/app/lib/api/updater', () => updaterApi);

import {
  autoCheckForUpdates,
  resetUpdateStore,
  useUpdate,
} from '@/app/lib/store/update';

const INFO: UpdateInfo = {
  hasUpdate: true,
  currentVersion: '0.13.0',
  latestVersion: '0.14.0',
  name: 'C-Drive PurgePop v0.14.0',
  notes: '修复与改进',
  publishedAt: '2026-12-28T00:00:00Z',
  htmlUrl: 'https://example.invalid/releases/v0.14.0',
  assetName: 'C-Drive.PurgePop_0.14.0_x64-setup.exe',
  assetUrl:
    'https://github.com/EagleClark/system-drive-cleaner/releases/download/v0.14.0/C-Drive.PurgePop_0.14.0_x64-setup.exe',
  assetSize: 2048,
  assetDigest: `sha256:${'a'.repeat(64)}`,
  downloadAvailable: true,
};

function snapshot(
  status: UpdateSnapshot['download']['status'],
  extra: Partial<UpdateSnapshot['download']> = {},
): UpdateSnapshot {
  return {
    info: INFO,
    download: {
      status,
      downloadedBytes: status === 'downloading' ? 1024 : 2048,
      totalBytes: 2048,
      version: '0.14.0',
      installerPath: status === 'ready' ? 'C:\\Temp\\PurgePop-setup.exe' : null,
      message: status === 'error' ? '下载失败' : null,
      ...extra,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetUpdateStore();
  updaterApi.apiInstallUpdate.mockResolvedValue(undefined);
  updaterApi.apiGetUpdateState.mockResolvedValue({
    info: null,
    download: {
      status: 'idle',
      downloadedBytes: 0,
      totalBytes: 0,
      version: null,
      installerPath: null,
      message: null,
    },
  });
});

describe('软件更新', () => {
  it('检查更新后保存新版本信息', async () => {
    updaterApi.apiCheckForUpdate.mockResolvedValue(INFO);

    const result = await useUpdate.getState().check();

    expect(result?.latestVersion).toBe('0.14.0');
    expect(useUpdate.getState().info?.hasUpdate).toBe(true);
    expect(useUpdate.getState().error).toBeNull();
    expect(useUpdate.getState().lastCheckedAt).toBeTypeOf('number');
  });

  it('检查失败时展示错误且不抛异常', async () => {
    updaterApi.apiCheckForUpdate.mockRejectedValue(
      new Error('无法连接 GitHub 更新服务'),
    );

    const result = await useUpdate.getState().check();

    expect(result).toBeNull();
    expect(useUpdate.getState().error).toContain('无法连接 GitHub 更新服务');
    expect(useUpdate.getState().checking).toBe(false);
  });

  it('下载完成并校验后调用安装命令', async () => {
    updaterApi.apiCheckForUpdate.mockResolvedValue(INFO);
    await useUpdate.getState().check();
    updaterApi.apiStartUpdateDownload.mockResolvedValue(
      snapshot('downloading'),
    );
    updaterApi.apiGetUpdateState.mockResolvedValue(snapshot('ready'));

    await useUpdate.getState().install();

    expect(updaterApi.apiStartUpdateDownload).toHaveBeenCalled();
    expect(updaterApi.apiGetUpdateState).toHaveBeenCalled();
    expect(updaterApi.apiInstallUpdate).toHaveBeenCalled();
    expect(useUpdate.getState().download?.status).toBe('ready');
    expect(useUpdate.getState().error).toBeNull();
  });

  it('启动时自动检查更新只执行一次', async () => {
    updaterApi.apiCheckForUpdate.mockResolvedValue(INFO);

    await autoCheckForUpdates();
    await autoCheckForUpdates();

    expect(updaterApi.apiCheckForUpdate).toHaveBeenCalledTimes(1);
  });
});
