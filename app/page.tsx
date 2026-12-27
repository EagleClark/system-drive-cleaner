'use client';

import { useEffect } from 'react';
import {
  ApartmentOutlined,
  ArrowRightOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  HistoryOutlined,
  LockOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { Button } from 'antd';
import { AppLink } from './components/AppLink';
import { DriveGauge } from './components/DriveGauge';
import { EmptyState } from './components/EmptyState';
import { LoadingPanel } from './components/LoadingPanel';
import { PageIntro } from './components/PageIntro';
import { RiskBadge } from './components/RiskBadge';
import { ScanStrip } from './components/ScanStrip';
import { formatBytes, formatCount, formatDateTime, formatPercent } from './lib/format';
import { HISTORY_MODE_LABELS, HISTORY_SOURCE_LABELS } from './lib/labels';
import { useCleanup } from './lib/store/cleanup';
import { isLlmActive, useLlm } from './lib/store/llm';
import { requestScanFlow } from './lib/scanFlow';
import { navigateTo } from './lib/navigation';

export default function DashboardPage() {
  const ready = useCleanup((state) => state.ready);
  const report = useCleanup((state) => state.report);
  const drive = useCleanup((state) => state.drive);
  const candidates = useCleanup((state) => state.candidates);
  const history = useCleanup((state) => state.history);
  const scanning = useCleanup((state) => state.scanning);
  const scanLabel = useCleanup((state) => state.scanLabel);
  const candidatesLoaded = useCleanup((state) => state.candidatesLoaded);
  const llmConfig = useLlm((state) => state.config);
  const llmEnabled = useLlm((state) => state.enabled);
  const llmActive = isLlmActive(llmConfig, llmEnabled);

  useEffect(() => {
    if (ready && scanning) {
      // 与全站导航保持一致：静态导出 + WebView2 下整页跳转更可靠。
      navigateTo('/cleanup');
    }
  }, [ready, scanning]);

  if (!ready) {
    return (
      <div className="app-page">
        <PageIntro
          title="空间概览"
          description="正在读取 C 盘与上次扫描结果…"
        />
        <LoadingPanel />
      </div>
    );
  }

  if (!report || !drive) {
    return (
      <div className="app-page">
        <PageIntro
          title="空间概览"
          description="还没有扫描结果。开始扫描后，这里会显示 C 盘占用与可清理空间。"
        />
        {scanning ? (
          <>
            <ScanStrip />
            <LoadingPanel label={scanLabel || '正在扫描 C 盘…'} />
          </>
        ) : (
          <EmptyState
            icon={<DeleteOutlined />}
            title="还没有扫描结果"
            action={
              <Button
                type="primary"
                onClick={requestScanFlow}
              >
                开始扫描
              </Button>
            }
          />
        )}
      </div>
    );
  }

  const cleanable = report.items.filter((item) => item.cleanable && item.exists);
  const safe = cleanable.filter((item) => item.risk === 'safe');
  const caution = cleanable.filter((item) => item.risk === 'caution');
  const manual = report.items.filter((item) => item.risk === 'risky' && item.exists);
  const largeFiles = candidates.filter((candidate) => candidate.source === '大文件');
  const aiCandidates = candidates.filter((candidate) => candidate.source !== '大文件');
  const safeLargeFiles = largeFiles.filter((candidate) => candidate.risk === 'safe');
  const cautionLargeFiles = largeFiles.filter((candidate) => candidate.risk !== 'safe');
  const safeLargeBytes = safeLargeFiles.reduce(
    (sum, candidate) => sum + candidate.sizeBytes,
    0,
  );
  const cautionLargeBytes = cautionLargeFiles.reduce(
    (sum, candidate) => sum + candidate.sizeBytes,
    0,
  );
  const largeFileBytes = safeLargeBytes + cautionLargeBytes;
  const safeAccessible = safe.filter((item) => !item.requiresAdmin || report.isAdmin);
  const safeAccessibleBytes =
    safeAccessible.reduce((sum, item) => sum + item.bytes, 0) + safeLargeBytes;
  const safeLocked = safe.filter(
    (item) => item.requiresAdmin && !report.isAdmin && item.bytes > 0,
  );
  const safeLockedBytes = safeLocked.reduce((sum, item) => sum + item.bytes, 0);
  const cautionBytes =
    caution.reduce((sum, item) => sum + item.bytes, 0) + cautionLargeBytes;
  const manualBytes = manual.reduce((sum, item) => sum + item.bytes, 0);
  const candidateBytes = candidates.reduce((sum, item) => sum + item.sizeBytes, 0);
  const allCleanableBytes = [...safe, ...caution].reduce(
    (sum, item) => sum + item.bytes,
    0,
  ) + safeLargeBytes + cautionLargeBytes;

  const expectedFreeable = allCleanableBytes;
  const otherUsed = Math.max(
    drive.usedBytes - allCleanableBytes - manualBytes,
    0,
  );
  const totalForMap = Math.max(
    drive.totalBytes,
    safe.reduce((sum, item) => sum + item.bytes, 0) +
      safeLargeBytes +
      cautionBytes +
      manualBytes +
      otherUsed +
      drive.freeBytes,
  );
  const segments = [
    {
      key: 'safe',
      label: '安全可清理',
      bytes: safe.reduce((sum, item) => sum + item.bytes, 0) + safeLargeBytes,
      color: 'var(--chart-safe)',
    },
    { key: 'caution', label: '谨慎可清理', bytes: cautionBytes, color: 'var(--chart-caution)' },
    { key: 'manual', label: '人工确认', bytes: manualBytes, color: 'var(--chart-manual)' },
    { key: 'other', label: '其他已用', bytes: otherUsed, color: 'var(--chart-other)' },
    { key: 'free', label: '可用空间', bytes: drive.freeBytes, color: 'var(--chart-free)' },
  ];

  return (
    <div className="app-page dashboard-page">
      <PageIntro
        title="空间概览"
      />

      <ScanStrip />

      <section className="dashboard-grid">
        <article className="drive-card reveal">
          <div className="drive-card-head">
            <div>
              <h2>{drive.drive} 盘空间</h2>
            </div>
            <span className={`admin-chip${report.isAdmin ? ' is-admin' : ''}`}>
              {report.isAdmin ? <SafetyCertificateOutlined /> : <LockOutlined />}
              {report.isAdmin ? '管理员模式' : '标准权限'}
            </span>
          </div>

          <div className="drive-card-body">
            <DriveGauge percent={drive.usedPercent} />
            <div className="drive-stat-list">
              <div className="drive-stat-row">
                <span>总容量</span>
                <strong>{formatBytes(drive.totalBytes)}</strong>
              </div>
              <div className="drive-stat-row">
                <span>已使用</span>
                <strong>
                  {formatBytes(drive.usedBytes)}
                  <small>{formatPercent(drive.usedPercent)}</small>
                </strong>
              </div>
              <div className="drive-stat-row">
                <span>可用空间</span>
                <strong className="is-accent">{formatBytes(drive.freeBytes)}</strong>
              </div>
            </div>
          </div>

          <div className="space-map">
            <div className="space-map-head">
              <span>空间去向</span>
            </div>
            <div
              className="space-map-bar"
              role="img"
              aria-label="C 盘空间构成：安全可清理、谨慎可清理、人工确认、其他已用与可用空间"
            >
              {segments
                .filter((segment) => segment.bytes > 0)
                .map((segment) => (
                  <span
                    key={segment.key}
                    title={`${segment.label} ${formatBytes(segment.bytes)}`}
                    style={{
                      width: `${Math.max(
                        0,
                        (segment.bytes / totalForMap) * 100,
                      )}%`,
                      background: segment.color,
                    }}
                  />
                ))}
            </div>
            <div className="space-map-legend">
              {segments.map((segment) => (
                <div className="space-legend-item" key={segment.key}>
                  <span
                    className="space-legend-dot"
                    style={{ background: segment.color }}
                  />
                  <span className="space-legend-label">{segment.label}</span>
                  <span className="space-legend-value">
                    {formatBytes(segment.bytes)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </article>

        <article className="scan-summary reveal reveal-delay-1">
          <div className="scan-summary-head">
            <div>
              <h2>本次扫描</h2>
            </div>
            <span className="scan-time">
              <ClockCircleOutlined />
              {formatDateTime(report.scannedAt)}
            </span>
          </div>

          <div className="scan-highlight">
            <span className="scan-highlight-label">当前可安全清理</span>
            <strong data-testid="safe-cleanable-bytes">
              {formatBytes(safeAccessibleBytes)}
            </strong>
            <span className="scan-highlight-meta">
              {formatCount(safeAccessible.length + safeLargeFiles.length)} 项 ·{' '}
              {formatCount(
                report.totalFiles + largeFiles.reduce((sum, file) => sum + file.fileCount, 0),
              )}{' '}
              个文件已扫描
            </span>
          </div>

          <div className="scan-risk-list">
            <div className="scan-risk-row">
              <div className="scan-risk-main">
                <RiskBadge risk="safe" />
                <span>{formatCount(safe.length + safeLargeFiles.length)} 项</span>
              </div>
              <strong>{formatBytes(safeAccessibleBytes)}</strong>
            </div>
            <div className="scan-risk-row">
              <div className="scan-risk-main">
                <RiskBadge risk="caution" />
                <span>{formatCount(caution.length + cautionLargeFiles.length)} 项</span>
              </div>
              <strong>{formatBytes(cautionBytes)}</strong>
            </div>
            <div className="scan-risk-row">
              <div className="scan-risk-main">
                <RiskBadge risk="risky" />
                <span>{formatCount(manual.length)} 项</span>
              </div>
              <strong>{formatBytes(manualBytes)}</strong>
            </div>
          </div>

          {safeLocked.length > 0 ? (
            <div className="scan-locked-note">
              <LockOutlined />
              <span>
                还有 {formatCount(safeLocked.length)} 项（{formatBytes(safeLockedBytes)}）需要管理员权限
              </span>
            </div>
          ) : null}

          <div className="scan-ai-note">
            <div>
              <ThunderboltOutlined />
              <span>
                {largeFiles.length > 0
                  ? `大文件 ${formatCount(largeFiles.length)} 项 · ${formatBytes(largeFileBytes)}`
                  : null}
                {largeFiles.length > 0 && llmActive ? ' · ' : null}
                {llmActive
                  ? candidatesLoaded
                    ? `AI 候选 ${formatCount(aiCandidates.length)} 项${
                        aiCandidates.length > 0 && candidateBytes > 0
                          ? ` · ${formatBytes(
                              aiCandidates.reduce(
                                (sum, candidate) => sum + candidate.sizeBytes,
                                0,
                              ),
                            )}`
                          : ''
                      }`
                    : 'AI 候选列表尚未加载'
                  : 'AI 研判未开启'}
              </span>
            </div>
            {!llmActive ? (
              <AppLink href="/settings" className="text-link">
                去配置 <ArrowRightOutlined />
              </AppLink>
            ) : candidatesLoaded && candidates.length > 0 ? (
              <AppLink href="/cleanup" className="text-link">
                去看看 <ArrowRightOutlined />
              </AppLink>
            ) : !candidatesLoaded ? (
              <AppLink href="/cleanup" className="text-link">
                去查找 <ArrowRightOutlined />
              </AppLink>
            ) : (
              <span className="muted">没有发现需要 AI 研判的候选</span>
            )}
          </div>

          <div className="scan-summary-actions">
            <AppLink href="/cleanup" className="action-link action-link-primary">
              查看清理建议 <ArrowRightOutlined />
            </AppLink>
            <span className="scan-summary-total">
              预计可处理 <strong>{formatBytes(expectedFreeable)}</strong>
            </span>
          </div>
        </article>
      </section>

      <section className="dashboard-lower">
        <article className="panel recent-panel reveal reveal-delay-2">
          <div className="panel-heading">
            <div>
              <h2>最近清理</h2>
            </div>
            <AppLink href="/history" className="text-link">
              全部记录 <ArrowRightOutlined />
            </AppLink>
          </div>

          {history.length === 0 ? (
            <div className="history-empty">
              <HistoryOutlined />
              <span>暂无清理记录</span>
            </div>
          ) : (
            <div className="recent-history-list">
              {history.slice(0, 3).map((entry) => (
                <div className="recent-history-row" key={entry.id}>
                  <div className="recent-history-icon">
                    {entry.source === 'mixed' ? (
                      <ApartmentOutlined />
                    ) : entry.source === 'ai' ? (
                      <RobotOutlined />
                    ) : (
                      <DeleteOutlined />
                    )}
                  </div>
                  <div className="recent-history-main">
                    <div className="recent-history-title">
                      {HISTORY_SOURCE_LABELS[entry.source]} ·{' '}
                      {HISTORY_MODE_LABELS[entry.mode]}
                      {entry.failedCount > 0 ? (
                        <span className="history-failed">
                          跳过 {formatCount(entry.failedCount)}
                        </span>
                      ) : null}
                    </div>
                    <div className="recent-history-meta">
                      {formatDateTime(entry.timestamp)} · {formatCount(entry.itemCount)} 项
                    </div>
                  </div>
                  <strong className="recent-history-bytes">
                    {formatBytes(entry.bytes)}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </article>

      </section>
    </div>
  );
}
