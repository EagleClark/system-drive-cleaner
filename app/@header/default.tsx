'use client';

import {
  HddOutlined,
  LoadingOutlined,
  ReloadOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { usePathname } from 'next/navigation';
import { ROUTER_MAP } from '../lib/constant';
import { formatBytes } from '../lib/format';
import { useCleanup } from '../lib/store/cleanup';
import { AppLink } from '../components/AppLink';
import { isLlmActive, useLlm } from '../lib/store/llm';
import { requestScanFlow } from '../lib/scanFlow';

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
  const llmConfig = useLlm((state) => state.config);
  const llmEnabled = useLlm((state) => state.enabled);
  const llmActive = isLlmActive(llmConfig, llmEnabled);

  const percent =
    scanTotal > 0 ? Math.min(100, Math.round((scanCurrent / scanTotal) * 100)) : 0;

  const handleScanAction = () => {
    if (scanning) {
      useCleanup.getState().cancelScan();
      return;
    }

    if (pathname === '/cleanup') {
      void useCleanup.getState().scanAll();
      return;
    }

    requestScanFlow();
  };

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
          <AppLink
            href="/cleanup"
            className="app-header-scan-state"
            title="查看扫描进度"
            data-testid="scan-status-link"
          >
            <LoadingOutlined spin />
            <span className="app-header-scan-label">{scanLabel || '正在扫描…'}</span>
            {scanTotal > 0 ? <span className="app-header-scan-count">{scanCurrent}/{scanTotal}</span> : null}
          </AppLink>
        ) : (
          <span className="app-header-drive">
            <HddOutlined />
            <span>{drive ? `C: 可用 ${formatBytes(drive.freeBytes)}` : '正在读取 C 盘'}</span>
          </span>
        )}
        <button
          type="button"
          className={`header-scan-button${scanning ? ' is-stop' : ''}`}
          onClick={handleScanAction}
          disabled={!ready || cleaning}
          title={
            scanning
              ? '停止当前扫描'
              : llmActive
                ? '重新扫描清理建议与候选项'
                : '重新扫描清理建议'
          }
          data-testid="scan-button"
        >
          {scanning ? <StopOutlined /> : <ReloadOutlined />}
          <span>{scanning ? '停止扫描' : '重新扫描'}</span>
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
