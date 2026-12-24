export const SCAN_AUTO_REFRESH_DAYS = 7;
export const SCAN_AUTO_REFRESH_MS = SCAN_AUTO_REFRESH_DAYS * 24 * 60 * 60 * 1000;

export function isScanFresh(scannedAt: number, now: number = Date.now()): boolean {
  if (!Number.isFinite(scannedAt) || scannedAt <= 0) {
    return false;
  }

  return now - scannedAt < SCAN_AUTO_REFRESH_MS;
}

export function nextAutoScanAt(scannedAt: number): number {
  return scannedAt + SCAN_AUTO_REFRESH_MS;
}
