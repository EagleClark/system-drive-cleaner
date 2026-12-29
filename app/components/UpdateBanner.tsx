'use client';

import { App, Button } from 'antd';
import {
  CloudDownloadOutlined,
  RocketOutlined,
} from '@ant-design/icons';
import { AppLink } from './AppLink';
import { apiOpenExternal } from '../lib/api/cleaner';
import { formatBytes, getErrorMessage } from '../lib/format';
import { useUpdate } from '../lib/store/update';

export function UpdateBanner() {
  const { message } = App.useApp();
  const info = useUpdate((state) => state.info);
  const download = useUpdate((state) => state.download);
  const installing = useUpdate((state) => state.installing);
  const error = useUpdate((state) => state.error);
  const dismissedVersion = useUpdate((state) => state.dismissedVersion);
  const install = useUpdate((state) => state.install);
  const dismiss = useUpdate((state) => state.dismiss);

  if (!info?.hasUpdate || dismissedVersion === info.latestVersion) {
    return null;
  }

  const transferring =
    download?.status === 'downloading' || download?.status === 'verifying';
  const ready =
    download?.status === 'ready' && download.version === info.latestVersion;
  const percent =
    download && download.totalBytes > 0
      ? Math.min(
          100,
          Math.round((download.downloadedBytes / download.totalBytes) * 100),
        )
      : 0;
  const busy = transferring || installing;

  const handleInstall = () => {
    void install();
  };

  const handleOpenRelease = async () => {
    try {
      await apiOpenExternal(info.htmlUrl);
    } catch (openError) {
      message.error(getErrorMessage(openError));
    }
  };

  const statusText = installing
    ? '正在安装更新，应用将自动重启…'
    : downloading(download?.status)
      ? download?.status === 'verifying'
        ? '正在校验更新文件…'
        : `正在下载更新… ${percent}%${
            download?.totalBytes
              ? `（${formatBytes(download.downloadedBytes)} / ${formatBytes(download.totalBytes)}）`
              : ''
          }`
      : error
        ? error
        : ready
          ? '更新已下载并校验完成，点击即可安装并重启。'
          : info.downloadAvailable
            ? `当前版本 v${info.currentVersion} · 可自动下载并校验安装包`
            : `当前版本 v${info.currentVersion} · 请前往发布页手动下载`;

  return (
    <div className="update-banner" role="status" data-testid="update-banner">
      <span className="update-banner-icon">
        <RocketOutlined />
      </span>
      <div className="update-banner-copy">
        <strong>发现新版本 v{info.latestVersion}</strong>
        <span className={error ? 'is-error' : undefined}>{statusText}</span>
      </div>
      {transferring ? (
        <div className="update-banner-progress" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </div>
      ) : null}
      <div className="update-banner-actions">
        <AppLink href="/settings" className="text-link">
          查看详情
        </AppLink>
        {info.downloadAvailable ? (
          <Button
            size="small"
            type="primary"
            icon={<CloudDownloadOutlined />}
            loading={busy}
            disabled={busy}
            onClick={handleInstall}
            data-testid="update-banner-install"
          >
            {installing ? '正在安装…' : error ? '重试更新' : '立即更新'}
          </Button>
        ) : (
          <Button
            size="small"
            type="primary"
            onClick={() => {
              void handleOpenRelease();
            }}
            data-testid="update-banner-release"
          >
            打开发布页
          </Button>
        )}
        {!busy ? (
          <Button size="small" type="text" onClick={dismiss}>
            稍后
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function downloading(status: string | undefined) {
  return status === 'downloading' || status === 'verifying';
}
