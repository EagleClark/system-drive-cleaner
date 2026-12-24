import { navigateTo } from './navigation';

export const SCAN_FLOW_PATH = '/cleanup?autostart=1';

export function requestScanFlow() {
  navigateTo(SCAN_FLOW_PATH);
}

export function consumeScanAutostart() {
  if (typeof window === 'undefined') {
    return false;
  }

  const url = new URL(window.location.href);
  if (url.searchParams.get('autostart') !== '1') {
    return false;
  }

  url.searchParams.delete('autostart');
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  return true;
}
