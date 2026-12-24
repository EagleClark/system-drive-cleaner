'use client';

import { useEffect, useRef } from 'react';
import {
  ArrowRightOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  CloseCircleFilled,
  ExclamationCircleFilled,
  LoadingOutlined,
  ReloadOutlined,
  StopOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { Button } from 'antd';
import { AppLink } from '../components/AppLink';
import { EmptyState } from '../components/EmptyState';
import { LoadingPanel } from '../components/LoadingPanel';
import { PageIntro } from '../components/PageIntro';
import { RiskBadge } from '../components/RiskBadge';
import {
  formatBytes,
  formatCount,
  formatDateTime,
  formatDuration,
} from '../lib/format';
import { useCleanup } from '../lib/store/cleanup';
import { isLlmActive, useLlm } from '../lib/store/llm';
import { navigateTo } from '../lib/navigation';
import { consumeScanAutostart } from '../lib/scanFlow';
import type {
  ScanChecklistItem,
  ScanItemStatus,
  ScanJobStatus,
} from '../lib/types';

const PAGE_TITLE = (
  <>
    扫描清单，
    <br />
    一项一项看清。
  </>
);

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

const AUTO_FORWARD_DELAY_MS = 1600;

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

export default function ScanPage() {
  const ready = useCleanup((state) => state.ready);
  const scanning = useCleanup((state) => state.scanning);
  const scanStatus = useCleanup((state) => state.scanStatus);
  const scanMode = useCleanup((state) => state.scanMode);
  const scanFollow = useCleanup((state) => state.scanFollow);
  const scanChecklist = useCleanup((state) => state.scanChecklist);
  const scanLabel = useCleanup((state) => state.scanLabel);
  const scanCurrent = useCleanup((state) => state.scanCurrent);
  const scanTotal = useCleanup((state) => state.scanTotal);
  const scanStartedAt = useCleanup((state) => state.scanStartedAt);
  const scanFinishedAt = useCleanup((state) => state.scanFinishedAt);
  const report = useCleanup((state) => state.report);
  const candidates = useCleanup((state) => state.candidates);
  const candidatesLoaded = useCleanup((state) => state.candidatesLoaded);
  const cleaning = useCleanup((state) => state.cleaning);
  const scanAll = useCleanup((state) => state.scanAll);
  const scanOnlyCandidates = useCleanup((state) => state.scanOnlyCandidates);
  const cancelScan = useCleanup((state) => state.cancelScan);
  const llmConfig = useLlm((state) => state.config);
  const llmEnabled = useLlm((state) => state.enabled);
  const llmActive = isLlmActive(llmConfig, llmEnabled);
  const isDesktop = useCleanup((state) => state.isDesktop);
  const running = scanning || scanStatus === 'running';
  const autostartHandledRef = useRef(false);

  const beginFollowScan = () => {
    void scanAll(true);
  };

  const beginCandidateScan = () => {
    void scanOnlyCandidates();
  };

  useEffect(() => {
    if (!ready || autostartHandledRef.current) {
      return;
    }
    autostartHandledRef.current = true;
    if (!consumeScanAutostart()) {
      return;
    }

    const state = useCleanup.getState();
    if (state.cleaning) {
      return;
    }
    if (state.scanning) {
      state.setScanFollow(true);
    } else {
      void scanAll(true);
    }
  }, [ready, scanAll]);

  const showFlowNote = scanFollow && running && scanMode !== 'candidates';
  const showAutoForward =
    scanFollow &&
    scanStatus === 'completed' &&
    scanMode !== 'candidates';

  useEffect(() => {
    if (!showAutoForward) {
      return;
    }

    const timer = window.setTimeout(() => {
      navigateTo('/cleanup');
    }, AUTO_FORWARD_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [showAutoForward]);

  const scanPageDescription = isDesktop
    ? '由重新扫描发起的清理扫描，完成后会自动进入清理建议；这里能看到每个项目的实时状态，也可以中途停止。'
    : '浏览器演示模式：以下为示例数据，不会读取本机磁盘；桌面端使用 Rust 真实扫描，完成后会自动进入清理建议。';

  if (!ready) {
    return (
      <div className="app-page">
        <PageIntro
          eyebrow="SCAN TASKS"
          title={PAGE_TITLE}
          description="扫描任务在 Rust 后台线程中执行，切换页面不会中断；这里能看到每个项目的实时状态。"
        />
        <LoadingPanel />
      </div>
    );
  }

  const percent =
    scanTotal > 0
      ? Math.min(100, Math.round((scanCurrent / scanTotal) * 100))
      : 0;
  const runningTitles = scanChecklist
    .filter((item) => item.status === 'running')
    .map((item) => item.title);
  const activeText = runningTitles.length > 0
    ? runningTitles.slice(0, 3).join('、')
    : scanLabel || '正在准备扫描…';
  const scanModeDescription =
    scanMode === 'candidates'
      ? '本次只查找 AI 候选，不重新扫描清理建议。'
      : scanMode === 'rules'
        ? '扫描清理建议。AI 研判未开启，本次不查找 AI 候选。'
        : '完整扫描清理建议，并同时查找 AI 候选。';

  return (
    <div className="app-page scan-page" data-testid="scan-page">
      <PageIntro
        eyebrow="SCAN TASKS"
        title={PAGE_TITLE}
        description={scanPageDescription}
      />

      {showAutoForward ? (
        <div
          className="scan-auto-forward"
          role="status"
          aria-live="polite"
          data-testid="scan-auto-forward"
        >
          <CheckCircleFilled />
          <div>
            <strong>扫描完成，正在进入清理建议</strong>
            <span>马上打开按风险分层的清理建议；需要复查时可以返回扫描清单。</span>
          </div>
          <AppLink href="/cleanup" className="action-link action-link-primary">
            立即查看 <ArrowRightOutlined />
          </AppLink>
        </div>
      ) : null}

      {scanChecklist.length === 0 && !running ? (
        <EmptyState
          icon={<ThunderboltOutlined />}
          title="当前进程还没有扫描任务"
          description={
            llmActive
              ? '完整扫描会逐项检查清理建议，同时查找 AI 候选。扫描一旦开始，就会在后台持续运行。'
              : '当前 AI 研判未开启，扫描只检查清理建议。配置模型后可再查找 AI 候选。扫描一旦开始，就会在后台持续运行。'
          }
          action={
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              onClick={beginFollowScan}
              data-testid="scan-page-start"
            >
              开始扫描
            </Button>
          }
        />
      ) : (
        <>
          <section className="panel scan-job-panel reveal">
            <div className="scan-job-top">
              <div>
                <div className="panel-kicker">
                  {isDesktop ? 'BACKGROUND SCAN · RUST' : 'BACKGROUND SCAN · DEMO'}
                </div>
                <h2>扫描任务</h2>
                <p className="scan-job-description">{scanModeDescription}</p>
                <div
                  className={`scan-source-line${isDesktop ? ' is-live' : ' is-demo'}`}
                  data-testid="scan-source"
                >
                  <span className="scan-source-badge">
                    {isDesktop ? '真实扫描' : '演示数据'}
                  </span>
                  <span>
                    {isDesktop
                      ? '内置 25 条清理规则名称固定；每次扫描的大小、文件数、耗时与完成状态都由 Rust 实时读取当前 C 盘得出。'
                      : '浏览器演示模式使用示例数据，不会读取本机 C 盘；完整功能请在桌面端运行。'}
                  </span>
                </div>
              </div>
              <span className={`scan-job-status is-${scanStatus}`} data-testid="scan-job-status">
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
                  {scanStartedAt ? `开始于 ${formatDateTime(scanStartedAt)}` : '尚未开始'}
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

            {showFlowNote ? (
              <div className="scan-flow-note" role="status" data-testid="scan-flow-note">
                <ArrowRightOutlined />
                <span>扫描完成后会自动进入清理建议，不需要手动点。</span>
              </div>
            ) : null}

            {scanStatus === 'failed' ? (
              <div className="scan-job-error">
                <ExclamationCircleFilled />
                <span>扫描失败，请稍后重试。已保留上一次完整结果。</span>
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
              ) : (
                <>
                  <Button
                    type="primary"
                    icon={<ReloadOutlined />}
                    disabled={cleaning}
                    onClick={beginFollowScan}
                    data-testid="scan-page-start"
                  >
                    重新扫描
                  </Button>
                  {llmActive ? (
                    <Button
                      icon={<ThunderboltOutlined />}
                      disabled={cleaning}
                      onClick={beginCandidateScan}
                      data-testid="scan-page-candidates"
                    >
                      仅查找 AI 候选
                    </Button>
                  ) : (
                    <AppLink href="/settings" className="action-link action-link-ghost">
                      配置 AI 研判 <ArrowRightOutlined />
                    </AppLink>
                  )}
                </>
              )}
              {report ? (
                <AppLink href="/cleanup" className="action-link action-link-ghost">
                  查看清理建议 <ArrowRightOutlined />
                </AppLink>
              ) : null}
            </div>
            <p className="scan-job-note">
              扫描在 Rust 后台任务中执行；切换页面、重新进入本页都不会中断。任务完成前可以随时停止。
            </p>
          </section>

          <section className="panel scan-checklist reveal reveal-delay-1" data-testid="scan-checklist">
            <div className="scan-checklist-head">
              <div>
                <div className="panel-kicker">CHECKLIST</div>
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
                        <span className="scan-item-group">AI 候选</span>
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
                            ? `${formatCount(candidates.length)} 个候选`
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
      )}
    </div>
  );
}
