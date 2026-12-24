'use client';

import {
  ArrowRightOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  EyeOutlined,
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
import { RelaunchButton } from './components/RelaunchButton';
import { RiskBadge } from './components/RiskBadge';
import { ScanStrip } from './components/ScanStrip';
import { formatBytes, formatCount, formatDateTime, formatPercent } from './lib/format';
import { HISTORY_MODE_LABELS, HISTORY_SOURCE_LABELS } from './lib/labels';
import { useCleanup } from './lib/store/cleanup';
import { isLlmActive, useLlm } from './lib/store/llm';

export default function DashboardPage() {
  const ready = useCleanup((state) => state.ready);
  const report = useCleanup((state) => state.report);
  const drive = useCleanup((state) => state.drive);
  const candidates = useCleanup((state) => state.candidates);
  const history = useCleanup((state) => state.history);
  const scanning = useCleanup((state) => state.scanning);
  const scanLabel = useCleanup((state) => state.scanLabel);
  const isDesktop = useCleanup((state) => state.isDesktop);
  const candidatesLoaded = useCleanup((state) => state.candidatesLoaded);
  const llmConfig = useLlm((state) => state.config);
  const llmEnabled = useLlm((state) => state.enabled);
  const llmActive = isLlmActive(llmConfig, llmEnabled);

  if (!ready) {
    return (
      <div className="app-page">
        <PageIntro
          eyebrow="SYSTEM DRIVE · C:"
          title={
            <>
              把空间还给系统，
              <br />
              把选择留给你。
            </>
          }
          description="DriveTidy 按安全等级整理 C 盘清理建议，先看清来源，再决定清理；拿不准的，交给你的 LLM。"
        />
        <LoadingPanel />
      </div>
    );
  }

  if (!report || !drive) {
    return (
      <div className="app-page">
        <PageIntro
          eyebrow="SYSTEM DRIVE · C:"
          title={
            <>
              把空间还给系统，
              <br />
              把选择留给你。
            </>
          }
          description="DriveTidy 按安全等级整理 C 盘清理建议，先看清来源，再决定清理；拿不准的，交给你的 LLM。"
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
            description="开始一次扫描，看看 C 盘里有哪些可以安全清理的缓存与临时文件。"
            action={
              <Button
                type="primary"
                onClick={() => {
                  void useCleanup.getState().scanAll();
                }}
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
  const safeAccessible = safe.filter((item) => !item.requiresAdmin || report.isAdmin);
  const safeAccessibleBytes = safeAccessible.reduce((sum, item) => sum + item.bytes, 0);
  const safeLocked = safe.filter(
    (item) => item.requiresAdmin && !report.isAdmin && item.bytes > 0,
  );
  const safeLockedBytes = safeLocked.reduce((sum, item) => sum + item.bytes, 0);
  const cautionBytes = caution.reduce((sum, item) => sum + item.bytes, 0);
  const manualBytes = manual.reduce((sum, item) => sum + item.bytes, 0);
  const candidateBytes = candidates.reduce((sum, item) => sum + item.sizeBytes, 0);
  const allCleanableBytes = [...safe, ...caution].reduce(
    (sum, item) => sum + item.bytes,
    0,
  );

  const expectedFreeable = allCleanableBytes;
  const otherUsed = Math.max(
    drive.usedBytes - allCleanableBytes - manualBytes,
    0,
  );
  const totalForMap = Math.max(
    drive.totalBytes,
    safe.reduce((sum, item) => sum + item.bytes, 0) +
      cautionBytes +
      manualBytes +
      otherUsed +
      drive.freeBytes,
  );
  const segments = [
    {
      key: 'safe',
      label: '安全可清理',
      bytes: safe.reduce((sum, item) => sum + item.bytes, 0),
      color: '#73e4b6',
    },
    { key: 'caution', label: '谨慎可清理', bytes: cautionBytes, color: '#e9b760' },
    { key: 'manual', label: '人工确认', bytes: manualBytes, color: '#d98263' },
    { key: 'other', label: '其他已用', bytes: otherUsed, color: '#6d8e80' },
    { key: 'free', label: '可用空间', bytes: drive.freeBytes, color: '#223b31' },
  ];

  return (
    <div className="app-page dashboard-page">
      <PageIntro
        eyebrow="SYSTEM DRIVE · C:"
        title={
          <>
            把空间还给系统，
            <br />
            把选择留给你。
          </>
        }
        description="DriveTidy 按安全等级整理 C 盘清理建议，先看清来源，再决定清理；拿不准的，交给你的 LLM。"
      />

      <ScanStrip />

      <section className="dashboard-grid">
        <article className="drive-card reveal">
          <div className="drive-card-head">
            <div>
              <div className="panel-kicker">SYSTEM VOLUME</div>
              <h2>{drive.drive} 盘空间仪表</h2>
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
              <div className="drive-stat-note">
                清理前会再次确认。你的文件始终留在本机，扫描不会上传任何文件内容。
              </div>
            </div>
          </div>

          <div className="space-map">
            <div className="space-map-head">
              <span>空间去向</span>
              <span>按容量估算</span>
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
              <div className="panel-kicker">LAST SCAN</div>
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
              {formatCount(safeAccessible.length)} 项 · 默认勾选 ·{' '}
              {formatCount(report.totalFiles)} 个文件已扫描
            </span>
          </div>

          <div className="scan-risk-list">
            <div className="scan-risk-row">
              <div className="scan-risk-main">
                <RiskBadge risk="safe" />
                <span>{formatCount(safe.length)} 项</span>
              </div>
              <strong>{formatBytes(safeAccessibleBytes)}</strong>
            </div>
            <div className="scan-risk-row">
              <div className="scan-risk-main">
                <RiskBadge risk="caution" />
                <span>{formatCount(caution.length)} 项</span>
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
                {!llmActive
                  ? 'AI 研判未开启'
                  : candidatesLoaded
                    ? `AI 候选项 ${formatCount(candidates.length)} 项${
                        candidateBytes > 0 ? ` · ${formatBytes(candidateBytes)}` : ''
                      }`
                    : 'AI 候选列表尚未加载'}
              </span>
            </div>
            {!llmActive ? (
              <AppLink href="/settings" className="text-link">
                去配置 <ArrowRightOutlined />
              </AppLink>
            ) : candidatesLoaded && candidates.length > 0 ? (
              <AppLink href="/ai-review" className="text-link">
                去看看 <ArrowRightOutlined />
              </AppLink>
            ) : !candidatesLoaded ? (
              <AppLink href="/ai-review" className="text-link">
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
              <div className="panel-kicker">ACTIVITY</div>
              <h2>最近清理</h2>
            </div>
            <AppLink href="/history" className="text-link">
              全部记录 <ArrowRightOutlined />
            </AppLink>
          </div>

          {history.length === 0 ? (
            <div className="history-empty">
              <HistoryOutlined />
              <span>还没有清理记录。完成一次清理后，会在这里留下本机记录。</span>
            </div>
          ) : (
            <div className="recent-history-list">
              {history.slice(0, 3).map((entry) => (
                <div className="recent-history-row" key={entry.id}>
                  <div className="recent-history-icon">
                    {entry.source === 'ai' ? (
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

        <article className="panel safety-panel reveal reveal-delay-3">
          <div className="panel-heading">
            <div>
              <div className="panel-kicker">GUARDRAILS</div>
              <h2>每次清理前，先过三道关</h2>
            </div>
          </div>

          <div className="safety-list">
            <div className="safety-row">
              <span className="safety-row-icon">
                <SafetyCertificateOutlined />
              </span>
              <div>
                <strong>默认只选安全项</strong>
                <p>临时文件与可重建的缓存才会默认勾选；谨慎与高风险项目需要你手动选择。</p>
              </div>
            </div>
            <div className="safety-row">
              <span className="safety-row-icon">
                <EyeOutlined />
              </span>
              <div>
                <strong>后果先看清，再确认</strong>
                <p>清理前展示每一项的体积、来源与影响，可随时改用“移入回收站”。</p>
              </div>
            </div>
            <div className="safety-row">
              <span className="safety-row-icon">
                <RobotOutlined />
              </span>
              <div>
                <strong>AI 只提建议，不自动执行</strong>
                <p>模型只收到文件名、路径、大小等元数据；任何 AI 建议都需要你手动勾选并确认。</p>
              </div>
            </div>
          </div>

          {!report.isAdmin && safeLocked.length > 0 ? (
            <div className="safety-admin-row">
              <div>
                <strong>系统缓存需要更高权限</strong>
                <span>以管理员身份重启后，可清理 Windows 临时目录等 {formatCount(safeLocked.length)} 项。</span>
              </div>
              {isDesktop ? <RelaunchButton size="small" /> : null}
            </div>
          ) : null}
        </article>
      </section>
    </div>
  );
}
