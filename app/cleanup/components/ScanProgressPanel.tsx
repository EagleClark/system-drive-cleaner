'use client';

import {
  CheckCircleFilled,
  ClockCircleOutlined,
  CloseCircleFilled,
  ExclamationCircleFilled,
  LoadingOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { Button } from 'antd';
import { RiskBadge } from '../../components/RiskBadge';
import {
  formatBytes,
  formatCount,
  formatDateTime,
  formatDuration,
} from '../../lib/format';
import { useCleanup } from '../../lib/store/cleanup';
import type {
  ScanChecklistItem,
  ScanItemStatus,
  ScanJobStatus,
} from '../../lib/types';

const STATUS_LABELS: Record<ScanJobStatus, string> = {
  idle: '尚未开始',
  running: '扫描进行中',
  completed: '扫描已完成',
  cancelled: '已停止扫描',
  failed: '扫描失败',
};

const ITEM_LABELS: Record<ScanItemStatus, string> = {
  pending: '等待中',
  running: '正在扫描',
  done: '完成',
  cancelled: '已取消',
  failed: '失败',
};

function ItemStatusIcon({ status }: { status: ScanItemStatus }) {
  if (status === 'running') {
    return <LoadingOutlined spin />;
  }
  if (status === 'done') {
    return <CheckCircleFilled />;
  }
  if (status === 'cancelled') {
    return <StopOutlined />;
  }
  if (status === 'failed') {
    return <CloseCircleFilled />;
  }
  return <ClockCircleOutlined />;
}

function ScanItemResult({ item }: { item: ScanChecklistItem }) {
  if (item.status !== 'done') {
    return <span className="scan-item-pending">{ITEM_LABELS[item.status]}</span>;
  }

  return (
    <>
      <strong>{formatBytes(item.bytes)}</strong>
      <span>{formatCount(item.fileCount)} 个文件</span>
    </>
  );
}

export function ScanProgressPanel() {
  const scanning = useCleanup((state) => state.scanning);
  const scanStatus = useCleanup((state) => state.scanStatus);
  const scanChecklist = useCleanup((state) => state.scanChecklist);
  const scanLabel = useCleanup((state) => state.scanLabel);
  const scanCurrent = useCleanup((state) => state.scanCurrent);
  const scanTotal = useCleanup((state) => state.scanTotal);
  const scanStartedAt = useCleanup((state) => state.scanStartedAt);
  const scanFinishedAt = useCleanup((state) => state.scanFinishedAt);
  const candidates = useCleanup((state) => state.candidates);
  const candidatesLoaded = useCleanup((state) => state.candidatesLoaded);
  const cleaning = useCleanup((state) => state.cleaning);
  const cancelScan = useCleanup((state) => state.cancelScan);
  const isDesktop = useCleanup((state) => state.isDesktop);

  const running = scanning || scanStatus === 'running';
  const percent =
    scanTotal > 0
      ? Math.min(100, Math.round((scanCurrent / scanTotal) * 100))
      : 0;
  const runningTitles = scanChecklist
    .filter((item) => item.status === 'running')
    .map((item) => item.title);
  const activeText =
    runningTitles.length > 0
      ? runningTitles.slice(0, 3).join('、')
      : scanLabel || '正在准备扫描…';
  return (
    <>
      <section
        className="panel scan-job-panel reveal"
        data-testid="scan-progress-panel"
      >
        <div className="scan-job-top">
          <div>
            <h2>扫描进度</h2>
            <div
              className={`scan-source-line${isDesktop ? ' is-live' : ' is-demo'}`}
              data-testid="scan-source"
            >
              <span className="scan-source-badge">
                {isDesktop ? '真实扫描' : '演示数据'}
              </span>
            </div>
          </div>
          <span
            className={`scan-job-status is-${scanStatus}`}
            data-testid="scan-job-status"
          >
            {running ? <LoadingOutlined spin /> : null}
            {scanStatus === 'completed' ? <CheckCircleFilled /> : null}
            {scanStatus === 'failed' ? <ExclamationCircleFilled /> : null}
            {STATUS_LABELS[scanStatus]}
          </span>
        </div>

        <div className="scan-job-progress" data-testid="scan-progress">
          <div className="scan-job-progress-head">
            <span>{scanLabel || (running ? '正在扫描…' : '扫描进度')}</span>
            <strong>
              {formatCount(scanCurrent)} / {formatCount(scanTotal)}
            </strong>
          </div>
          <div
            className="scan-job-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <span style={{ width: `${percent}%` }} />
          </div>
          <div className="scan-job-progress-foot">
            <span>{percent}%</span>
            <span>
              {scanStartedAt
                ? `开始于 ${formatDateTime(scanStartedAt)}`
                : '尚未开始'}
            </span>
            {scanFinishedAt ? (
              <span>结束于 {formatDateTime(scanFinishedAt)}</span>
            ) : null}
          </div>
        </div>

        {running ? (
          <div className="scan-job-now" role="status">
            <LoadingOutlined spin />
            <span>正在并行扫描：{activeText}</span>
          </div>
        ) : null}

        <div className="scan-job-actions">
          {running ? (
            <Button
              danger
              icon={<StopOutlined />}
              disabled={cleaning}
              onClick={cancelScan}
              data-testid="scan-page-stop"
            >
              停止扫描
            </Button>
          ) : null}
        </div>
      </section>

      <section
        className="panel scan-checklist reveal reveal-delay-1"
        data-testid="scan-checklist"
      >
        <div className="scan-checklist-head">
          <div>
            <h2>逐项扫描清单</h2>
          </div>
          <span className="scan-checklist-count">
            {formatCount(scanCurrent)} / {formatCount(scanTotal)} 项已完成
          </span>
        </div>

        <div className="scan-checklist-list">
          {scanChecklist.map((item) => (
            <div
              className={`scan-item is-${item.status}`}
              key={item.key}
              data-testid={`scan-item-${item.key}`}
              data-status={item.status}
            >
              <span className="scan-item-index">
                <ItemStatusIcon status={item.status} />
              </span>
              <div className="scan-item-main">
                <div className="scan-item-title">
                  <span>{item.title}</span>
                  {item.group === 'rules' && item.risk ? (
                    <RiskBadge risk={item.risk} />
                  ) : (
                    <span className="scan-item-group">
                      {item.group === 'large-files' ? '大文件' : 'AI 候选'}
                    </span>
                  )}
                </div>
                <div className="scan-item-meta">
                  <span>{ITEM_LABELS[item.status]}</span>
                  {item.status === 'done' && item.durationMs > 0 ? (
                    <span>· {formatDuration(item.durationMs)}</span>
                  ) : null}
                </div>
              </div>
              <div className="scan-item-result">
                {item.group === 'candidates' && item.status === 'done' ? (
                  <>
                    <strong>
                      {scanStatus === 'completed' && candidatesLoaded
                        ? `${formatCount(
                            candidates.filter(
                              (candidate) => candidate.source !== '大文件',
                            ).length,
                          )} 个候选`
                        : '查找完成'}
                    </strong>
                    <span>{formatBytes(item.bytes)}</span>
                  </>
                ) : (
                  <ScanItemResult item={item} />
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
