import { describe, expect, it } from 'vitest';
import { SCAN_FLOW_PATH, consumeScanAutostart } from '@/app/lib/scanFlow';

describe('扫描流程自动开始参数', () => {
  it('读取 autostart 后移除参数并保留其他查询项', () => {
    window.history.replaceState(null, '', '/cleanup?autostart=1&source=test');

    expect(SCAN_FLOW_PATH).toBe('/cleanup?autostart=1');
    expect(consumeScanAutostart()).toBe(true);
    expect(window.location.pathname).toBe('/cleanup');
    expect(window.location.search).toBe('?source=test');
    expect(consumeScanAutostart()).toBe(false);
  });

  it('没有 autostart 时不会触发启动', () => {
    window.history.replaceState(null, '', '/cleanup?source=test');

    expect(consumeScanAutostart()).toBe(false);
    expect(window.location.search).toBe('?source=test');
  });
});
