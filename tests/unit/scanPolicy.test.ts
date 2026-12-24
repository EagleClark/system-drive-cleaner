import { describe, expect, it } from 'vitest';
import {
  SCAN_AUTO_REFRESH_DAYS,
  SCAN_AUTO_REFRESH_MS,
  isScanFresh,
  nextAutoScanAt,
} from '@/app/lib/scanPolicy';

describe('扫描刷新策略', () => {
  const now = 1_700_000_000_000;

  it('首次运行和过期扫描都需要自动扫描', () => {
    expect(isScanFresh(0, now)).toBe(false);
    expect(isScanFresh(now - SCAN_AUTO_REFRESH_MS, now)).toBe(false);
  });

  it('有效期内复用本机缓存', () => {
    expect(isScanFresh(now - 60_000, now)).toBe(true);
    expect(SCAN_AUTO_REFRESH_DAYS).toBe(7);
    expect(nextAutoScanAt(now)).toBe(now + SCAN_AUTO_REFRESH_MS);
  });
});
