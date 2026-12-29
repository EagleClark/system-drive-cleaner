import { beforeEach, describe, expect, it } from 'vitest';
import {
  AUTO_SCAN_DAY_OPTIONS,
  LARGE_FILE_THRESHOLD_DEFAULT_MB,
  LARGE_FILE_THRESHOLD_MAX_MB,
  LARGE_FILE_THRESHOLD_MIN_MB,
  normalizeLargeFileThresholdMb,
  resetSettingsStore,
  useSettings,
} from '@/app/lib/store/settings';
import { resolveTheme, useTheme } from '@/app/lib/store/theme';

describe('本机设置', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetSettingsStore();
    useSettings.getState().init();
  });

  it('默认移入回收站、每 7 天自动扫描', () => {
    expect(useSettings.getState().cleanMode).toBe('recycle');
    expect(useSettings.getState().autoScanDays).toBe(7);
    expect(useSettings.getState().largeFileThresholdMb).toBe(
      LARGE_FILE_THRESHOLD_DEFAULT_MB,
    );
    expect(useSettings.getState().autoCheckUpdates).toBe(true);
    expect(AUTO_SCAN_DAY_OPTIONS).toContain(0);
  });

  it('清理方式、自动扫描间隔、大文件阈值与更新检查写入本地存储并保持', () => {
    useSettings.getState().setCleanMode('permanent');
    useSettings.getState().setAutoScanDays(30);
    useSettings.getState().setLargeFileThresholdMb(1024);
    useSettings.getState().setAutoCheckUpdates(false);
    const stored = JSON.parse(
      window.localStorage.getItem('purgepop-settings-v1') ?? '{}',
    );
    expect(stored).toEqual({
      cleanMode: 'permanent',
      autoScanDays: 30,
      largeFileThresholdMb: 1024,
      autoCheckUpdates: false,
    });

    // 模拟重新打开应用：重新从本地存储读取（不删除键）。
    useSettings.getState().init();
    expect(useSettings.getState().cleanMode).toBe('permanent');
    expect(useSettings.getState().autoScanDays).toBe(30);
    expect(useSettings.getState().largeFileThresholdMb).toBe(1024);
    expect(useSettings.getState().autoCheckUpdates).toBe(false);
  });

  it('损坏或越界的设置回退到默认值', () => {
    window.localStorage.setItem(
      'purgepop-settings-v1',
      JSON.stringify({ cleanMode: 'nope', autoScanDays: 3 }),
    );
    useSettings.getState().init();
    expect(useSettings.getState().cleanMode).toBe('recycle');
    expect(useSettings.getState().autoScanDays).toBe(7);

    useSettings.getState().setAutoScanDays(3);
    expect(useSettings.getState().autoScanDays).toBe(7);
    expect(useSettings.getState().largeFileThresholdMb).toBe(
      LARGE_FILE_THRESHOLD_DEFAULT_MB,
    );
  });

  it('大文件阈值限制在 50–10240 MB 之间', () => {
    expect(normalizeLargeFileThresholdMb(10)).toBe(LARGE_FILE_THRESHOLD_MIN_MB);
    expect(normalizeLargeFileThresholdMb(99999)).toBe(
      LARGE_FILE_THRESHOLD_MAX_MB,
    );
    expect(normalizeLargeFileThresholdMb(Number.NaN)).toBe(
      LARGE_FILE_THRESHOLD_DEFAULT_MB,
    );
    expect(normalizeLargeFileThresholdMb(500.6)).toBe(501);

    useSettings.getState().setLargeFileThresholdMb(10240);
    expect(useSettings.getState().largeFileThresholdMb).toBe(10240);
    useSettings.getState().setLargeFileThresholdMb(1);
    expect(useSettings.getState().largeFileThresholdMb).toBe(
      LARGE_FILE_THRESHOLD_MIN_MB,
    );
  });
});

describe('主题偏好', () => {
  it('跟随系统时根据系统配色解析主题', () => {
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
    // 测试环境的 matchMedia 固定返回 matches=false（浅色）。
    expect(resolveTheme('system')).toBe('light');
  });

  it('切换主题写入偏好键与旧的兼容键', () => {
    useTheme.getState().setPreference('dark');
    useTheme.getState().switchTheme();
    expect(useTheme.getState().theme).toBe('light');
    expect(useTheme.getState().preference).toBe('light');
    expect(window.localStorage.getItem('purgepop-theme-preference')).toBe('light');
    expect(window.localStorage.getItem('drivetidy-theme')).toBe('light');
  });
});
