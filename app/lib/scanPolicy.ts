export const SCAN_AUTO_REFRESH_DAYS = 7;
export const SCAN_AUTO_REFRESH_MS = SCAN_AUTO_REFRESH_DAYS * 24 * 60 * 60 * 1000;

/** 自动扫描是否已过期；autoScanDays 为 0 表示从不自动扫描。 */
export function isScanFresh(
  scannedAt: number,
  now: number = Date.now(),
  autoScanDays: number = SCAN_AUTO_REFRESH_DAYS,
): boolean {
  if (!Number.isFinite(scannedAt) || scannedAt <= 0) {
    return false;
  }
  if (!Number.isFinite(autoScanDays) || autoScanDays <= 0) {
    return false;
  }

  return now - scannedAt < autoScanDays * 24 * 60 * 60 * 1000;
}

export function nextAutoScanAt(
  scannedAt: number,
  autoScanDays: number = SCAN_AUTO_REFRESH_DAYS,
): number | null {
  if (!Number.isFinite(scannedAt) || scannedAt <= 0) {
    return null;
  }
  if (!Number.isFinite(autoScanDays) || autoScanDays <= 0) {
    return null;
  }
  return scannedAt + autoScanDays * 24 * 60 * 60 * 1000;
}
