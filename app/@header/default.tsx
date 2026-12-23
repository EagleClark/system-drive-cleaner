'use client';

import {
  HddOutlined,
  LoadingOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { usePathname } from 'next/navigation';
import { ROUTER_MAP } from '../lib/constant';
import { formatBytes } from '../lib/format';
import { useCleanup } from '../lib/store/cleanup';

export default function Header() {
  const pathname = usePathname();
  const route = ROUTER_MAP[pathname];
  const scanning = useCleanup((state) => state.scanning);
  const cleaning = useCleanup((state) => state.cleaning);
  const scanLabel = useCleanup((state) => state.scanLabel);
  const scanCurrent = useCleanup((state) => state.scanCurrent);
  const scanTotal = useCleanup((state) => state.scanTotal);
  const drive = useCleanup((state) => state.drive);
  const ready = useCleanup((state) => state.ready);

  const percent =
    scanTotal > 0 ? Math.min(100, Math.round((scanCurrent / scanTotal) * 100)) : 0;

  return (
    <div className="app-header-inner">
      <div className="app-header-title">
        <div className="app-header-kicker">DRIVETIDY / C:</div>
        <div className="app-header-heading">
          <span data-testid="page-title">{route?.title ?? 'DriveTidy'}</span>
          <span className="app-header-subtitle">{route?.subtitle ?? 'Windows C 盘清理助手'}</span>
        </div>
      </div>

      <div className="app-header-actions">
        {scanning ? (
          <span className="app-header-scan-state">
            <LoadingOutlined spin />
            <span className="app-header-scan-label">{scanLabel || '正在扫描…'}</span>
            {scanTotal > 0 ? <span className="app-header-scan-count">{scanCurrent}/{scanTotal}</span> : null}
          </span>
        ) : (
          <span className="app-header-drive">
            <HddOutlined />
            <span>{drive ? `C: 可用 ${formatBytes(drive.freeBytes)}` : '正在读取 C 盘'}</span>
          </span>
        )}
        <button
          type="button"
          className="header-scan-button"
          onClick={() => {
            void useCleanup.getState().scanAll();
          }}
          disabled={!ready || scanning || cleaning}
          title="重新扫描清理建议与候选项"
          data-testid="scan-button"
        >
          {scanning ? <LoadingOutlined spin /> : <ReloadOutlined />}
          <span>{scanning ? '扫描中' : '重新扫描'}</span>
        </button>
      </div>

      {scanning ? (
        <div className="header-progress" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </div>
      ) : null}
    </div>
  );
}
