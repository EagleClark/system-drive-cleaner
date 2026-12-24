'use client';

import { StopOutlined } from '@ant-design/icons';
import { useCleanup } from '../lib/store/cleanup';

export function ScanStrip() {
  const scanning = useCleanup((state) => state.scanning);
  const scanLabel = useCleanup((state) => state.scanLabel);

  if (!scanning) {
    return null;
  }

  return (
    <div className="page-scan-strip" role="status">
      <span className="page-scan-pulse" />
      <span className="page-scan-copy">{scanLabel || '正在扫描…'}</span>
      <button
        type="button"
        className="page-scan-stop"
        onClick={() => {
          useCleanup.getState().cancelScan();
        }}
        data-testid="cancel-scan"
      >
        <StopOutlined /> 停止扫描
      </button>
    </div>
  );
}
