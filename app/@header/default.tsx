'use client';

import {
  HddOutlined,
  LoadingOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  ReloadOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { Tooltip } from 'antd';
import { usePathname } from 'next/navigation';
import { formatBytes, formatPercent } from '../lib/format';
import { useCleanup } from '../lib/store/cleanup';
import { useUi } from '../lib/store/ui';
import { AppLink } from '../components/AppLink';
import { isLlmActive, useLlm } from '../lib/store/llm';
import { requestScanFlow } from '../lib/scanFlow';

export default function Header() {
  const pathname = usePathname();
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
  const collapsed = useUi((state) => state.collapsed);
  const toggleSider = useUi((state) => state.toggleSider);

  const percent =
    scanTotal > 0 ? Math.min(100, Math.round((scanCurrent / scanTotal) * 100)) : 0;
  const usedPercent = drive
    ? Math.max(0, Math.min(100, drive.usedPercent))
    : 0;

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
      <div className="app-header-left">
        <button
          type="button"
          className="header-icon-button"
          onClick={toggleSider}
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
          title={collapsed ? '展开侧栏' : '收起侧栏'}
          data-testid="sider-toggle"
        >
          {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
        </button>

        {scanning ? (
          <AppLink
            href="/cleanup"
            className="app-header-scan-state"
            title="查看扫描进度"
            data-testid="scan-status-link"
          >
            <LoadingOutlined spin />
            <span className="app-header-scan-label">{scanLabel || '正在扫描…'}</span>
            {scanTotal > 0 ? (
              <span className="app-header-scan-count">
                {scanCurrent}/{scanTotal}
              </span>
            ) : null}
          </AppLink>
        ) : (
          <div className="app-header-drive" data-testid="header-drive">
            <span className="app-header-drive-icon">
              <HddOutlined />
            </span>
            <div className="app-header-drive-copy">
              <span className="app-header-drive-label">
                {drive ? (
                  <>
                    <strong>{drive.drive}</strong> 已用 {formatPercent(drive.usedPercent, 0)}
                  </>
                ) : (
                  '正在读取 C 盘'
                )}
              </span>
              {drive ? (
                <span className="app-header-drive-meta">
                  可用 {formatBytes(drive.freeBytes)}
                </span>
              ) : null}
            </div>
            {drive ? (
              <span
                className="app-header-drive-bar"
                role="img"
                aria-label={`C 盘已使用 ${formatPercent(drive.usedPercent, 0)}`}
              >
                <span style={{ width: `${usedPercent}%` }} />
              </span>
            ) : null}
          </div>
        )}
      </div>

      <Tooltip
        title={
          scanning
            ? '停止当前扫描'
            : llmActive
              ? '重新扫描清理建议与候选项'
              : '重新扫描清理建议'
        }
      >
        <button
          type="button"
          className={`header-scan-button${scanning ? ' is-stop' : ''}`}
          onClick={handleScanAction}
          disabled={!ready || cleaning}
          data-testid="scan-button"
        >
          {scanning ? <StopOutlined /> : <ReloadOutlined />}
          <span>{scanning ? '停止扫描' : '重新扫描'}</span>
        </button>
      </Tooltip>

      {scanning ? (
        <div className="header-progress" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </div>
      ) : null}
    </div>
  );
}
