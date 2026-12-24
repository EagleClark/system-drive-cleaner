'use client';

import { StopOutlined } from '@ant-design/icons';
import { AppLink } from './AppLink';
import { useCleanup } from '../lib/store/cleanup';

export function ScanStrip() {
  const scanning = useCleanup((state) => state.scanning);
  const scanLabel = useCleanup((state) => state.scanLabel);
  const scanCurrent = useCleanup((state) => state.scanCurrent);
  const scanTotal = useCleanup((state) => state.scanTotal);

  if (!scanning) {
    return null;
  }

  return (
    <div className="page-scan-strip" role="status">
      <span className="page-scan-pulse" />
      <span className="page-scan-copy">
        {scanLabel || '正在扫描…'}
        {scanTotal > 0 ? ` ${scanCurrent}/${scanTotal}` : ''}
      </span>
      <AppLink href="/cleanup" className="page-scan-link" data-testid="scan-list-link">
        查看进度
      </AppLink>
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
