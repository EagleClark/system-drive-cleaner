'use client';

import { useMemo, useState } from 'react';
import {
  ApartmentOutlined,
  ArrowRightOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  FileSearchOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { App, Button } from 'antd';
import { AppLink } from '../components/AppLink';
import { CandidateRow } from './components/CandidateRow';
import { CleanConfirmModal, type ConfirmCleanItem } from '../components/CleanConfirmModal';
import { CleanResultModal } from '../components/CleanResultModal';
import { EmptyState } from '../components/EmptyState';
import { IgnoredCandidatesModal } from './components/IgnoredCandidatesModal';
import { LoadingPanel } from '../components/LoadingPanel';
import { ModeControl } from '../components/ModeControl';
import { PageIntro } from '../components/PageIntro';
import { ScanStrip } from '../components/ScanStrip';
import { WorkspaceTabs } from '../components/WorkspaceTabs';
import { TreeReviewModal } from './components/TreeReviewModal';
import { TreeRootRow } from './components/TreeRootRow';
import { formatBytes, formatCount, getErrorMessage } from '../lib/format';
import { isLlmActive, isLlmConfigured, isLlmReady, useLlm } from '../lib/store/llm';
import { useCleanup } from '../lib/store/cleanup';
import { requestScanFlow } from '../lib/scanFlow';
import type { AiCandidate, CleanResult, CleanTransport } from '../lib/types';

const PAGE_TITLE = 'AI 研判';

function isFlatCandidate(candidate: AiCandidate) {
  return candidate.source !== '大目录' && candidate.source !== '目录树';
}

export default function AiReviewPage() {
  const { message } = App.useApp();
  const ready = useCleanup((state) => state.ready);
  const scanning = useCleanup((state) => state.scanning);
  const scanLabel = useCleanup((state) => state.scanLabel);
  const candidates = useCleanup((state) => state.candidates);
  const ignoredCandidates = useCleanup((state) => state.ignoredCandidates);
  const candidatesLoaded = useCleanup((state) => state.candidatesLoaded);
  const verdicts = useCleanup((state) => state.verdicts);
  const selectedCandidateIds = useCleanup((state) => state.selectedCandidateIds);
  const toggleCandidate = useCleanup((state) => state.toggleCandidate);
  const setCandidateSelection = useCleanup((state) => state.setCandidateSelection);
  const clearCandidateSelection = useCleanup((state) => state.clearCandidateSelection);
  const ignoreCandidate = useCleanup((state) => state.ignoreCandidate);
  const unignoreCandidate = useCleanup((state) => state.unignoreCandidate);
  const restoreAllIgnoredCandidates = useCleanup(
    (state) => state.restoreAllIgnoredCandidates,
  );
  const analyzeAll = useCleanup((state) => state.analyzeAll);
  const analyzing = useCleanup((state) => state.analyzing);
  const cleaning = useCleanup((state) => state.cleaning);
  const cleanCandidates = useCleanup((state) => state.cleanCandidates);
  const scanOnlyCandidates = useCleanup((state) => state.scanOnlyCandidates);

  const config = useLlm((state) => state.config);
  const llmEnabled = useLlm((state) => state.enabled);

  const [mode, setMode] = useState<CleanTransport>('recycle');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const [result, setResult] = useState<CleanResult | null>(null);
  const [processing, setProcessing] = useState(false);
  const [ignoredOpen, setIgnoredOpen] = useState(false);
  const [treeRoot, setTreeRoot] = useState<AiCandidate | null>(null);

  const configured = isLlmConfigured(config);
  const llmReady = isLlmReady(config);
  const active = isLlmActive(config, llmEnabled);
  const canAnalyze = active;

  const flatCandidates = useMemo(() => candidates.filter(isFlatCandidate), [candidates]);
  const largeDirectories = useMemo(
    () => candidates.filter((candidate) => candidate.source === '大目录'),
    [candidates],
  );
  const largeDirectoryBytes = useMemo(
    () => largeDirectories.reduce((sum, candidate) => sum + candidate.sizeBytes, 0),
    [largeDirectories],
  );
  const analyzedCount = useMemo(
    () => flatCandidates.filter((candidate) => verdicts[candidate.id]).length,
    [flatCandidates, verdicts],
  );
  const deleteRecommended = useMemo(
    () =>
      flatCandidates.filter(
        (candidate) => verdicts[candidate.id]?.verdict === 'delete',
      ),
    [flatCandidates, verdicts],
  );
  const selectedCandidates = useMemo(
    () =>
      flatCandidates.filter((candidate) =>
        selectedCandidateIds.includes(candidate.id),
      ),
    [flatCandidates, selectedCandidateIds],
  );
  const totalCandidateBytes = useMemo(
    () => flatCandidates.reduce((sum, candidate) => sum + candidate.sizeBytes, 0),
    [flatCandidates],
  );

  if (!ready || (active && scanning && candidates.length === 0)) {
    return (
      <div className="app-page">
        <PageIntro
          title={PAGE_TITLE}
        />
        <WorkspaceTabs active="ai-review" />
        <ScanStrip />
        <LoadingPanel label={scanning ? scanLabel || '正在寻找候选项…' : '正在读取本机候选项…'} />
      </div>
    );
  }

  const selectedBytes = selectedCandidates.reduce(
    (sum, candidate) => sum + candidate.sizeBytes,
    0,
  );
  const busy = scanning || analyzing || cleaning || processing;
  const confirmItems: ConfirmCleanItem[] = selectedCandidates.map((candidate) => ({
    id: candidate.id,
    title: candidate.name,
    bytes: candidate.sizeBytes,
    fileCount: candidate.fileCount,
  }));

  const handleAnalyze = async () => {
    const analyzed = await analyzeAll(config);
    if (analyzed) {
      message.success(`模型已完成 ${analyzed.length} 项研判，结果仅供辅助。`);
    }
  };

  const handleConfirm = async () => {
    setProcessing(true);
    try {
      const cleaned = await cleanCandidates(mode);
      setConfirmOpen(false);
      setResult(cleaned);
      setResultOpen(true);
      const remaining = flatCandidates.length - selectedCandidates.length;
      message.success(
        remaining > 0
          ? `已处理 ${formatCount(selectedCandidates.length)} 项，缓存/文件候选还剩 ${formatCount(remaining)} 项。`
          : '当前缓存/文件候选已全部处理。',
      );
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setProcessing(false);
    }
  };

  const handleIgnore = (candidateId: string) => {
    const candidate = candidates.find((item) => item.id === candidateId);
    ignoreCandidate(candidateId);
    message.info(
      `已把 ${candidate?.name ?? '这个项目'} 加入不处理清单，可在页面右上角管理。`,
    );
  };

  const handleOpenTree = (candidate: AiCandidate) => {
    setTreeRoot(candidate);
  };

  return (
    <div className="app-page ai-page">
      <PageIntro
        title={PAGE_TITLE}
        actions={
          <div className="ai-intro-actions">
            <Button
              className="ai-ignored-trigger"
              icon={<EyeInvisibleOutlined />}
              onClick={() => setIgnoredOpen(true)}
              data-testid="ai-open-ignored"
            >
              不处理清单（{ignoredCandidates.length}）
            </Button>
            <AppLink
              href="/settings"
              className={`model-chip${canAnalyze ? ' is-ready' : ''}`}
              data-testid="model-chip"
            >
              <span className="model-chip-dot" />
              <span>
                {!llmReady
                  ? configured
                    ? '还差 API Key'
                    : '尚未配置模型'
                  : !llmEnabled
                    ? 'AI 研判已关闭'
                    : config.model || '未填写模型'}
              </span>
              <SettingOutlined />
            </AppLink>
          </div>
        }
      />

      <WorkspaceTabs active="ai-review" />

      <ScanStrip />

      {!active ? (
        <EmptyState
          icon={<SettingOutlined />}
          title={!llmReady ? '先配置模型，再开启 AI 研判' : 'AI 研判当前已关闭'}
          action={
            <AppLink href="/settings" className="action-link action-link-primary">
              去设置 <ArrowRightOutlined />
            </AppLink>
          }
        />
      ) : !candidatesLoaded ? (
        <EmptyState
          icon={<FileSearchOutlined />}
          title="AI 候选列表尚未加载"
          action={
            <Button
              type="primary"
              loading={scanning}
              onClick={() => {
                void scanOnlyCandidates();
              }}
              data-testid="ai-scan-candidates"
            >
              查找 AI 候选
            </Button>
          }
        />
      ) : (
        <>
          {largeDirectories.length > 0 ? (
            <section
              className="ai-tree-section reveal"
              data-testid="ai-tree-section"
            >
              <div className="ai-tree-head">
                <div>
                  <h2>
                    <ApartmentOutlined /> 大目录
                  </h2>
                </div>
                <div className="ai-tree-stats">
                  <strong>{formatCount(largeDirectories.length)}</strong>
                  <span>个目录 · {formatBytes(largeDirectoryBytes)}</span>
                </div>
              </div>
              <div className="tree-root-list">
                {largeDirectories.map((candidate) => (
                  <TreeRootRow
                    key={candidate.id}
                    candidate={candidate}
                    disabled={busy}
                    onOpenTree={handleOpenTree}
                    onIgnore={handleIgnore}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {flatCandidates.length > 0 ? (
            <>
              <section className="ai-summary panel reveal">
                <div className="ai-summary-top">
                  <div className="ai-summary-copy">
                    <h2>缓存与旧文件</h2>
                  </div>
                  <div className="ai-summary-actions">
                    {deleteRecommended.length > 0 ? (
                      <Button
                        type="dashed"
                        icon={<SafetyCertificateOutlined />}
                        disabled={busy}
                        onClick={() =>
                          setCandidateSelection(
                            deleteRecommended.map((item) => item.id),
                          )
                        }
                        data-testid="ai-bulk-select"
                      >
                        勾选建议清理（{deleteRecommended.length}）
                      </Button>
                    ) : null}
                    <Button
                      type="primary"
                      size="large"
                      icon={<ThunderboltOutlined />}
                      loading={analyzing}
                      disabled={!canAnalyze || busy || flatCandidates.length === 0}
                      onClick={() => {
                        void handleAnalyze();
                      }}
                      data-testid="ai-analyze-button"
                    >
                      {analyzedCount > 0
                        ? `重新分析全部 ${flatCandidates.length} 项`
                        : `让 AI 分析全部 ${flatCandidates.length} 项`}
                    </Button>
                  </div>
                </div>

                <div className="ai-metrics">
                  <div className="ai-metric">
                    <span>缓存 / 文件</span>
                    <strong>{formatCount(flatCandidates.length)}</strong>
                    <small>{formatBytes(totalCandidateBytes)}</small>
                  </div>
                  <div className="ai-metric">
                    <span>已完成研判</span>
                    <strong>{formatCount(analyzedCount)}</strong>
                    <small>
                      {flatCandidates.length > 0
                        ? `${Math.round((analyzedCount / flatCandidates.length) * 100)}%`
                        : '—'}
                    </small>
                  </div>
                  <div className="ai-metric">
                    <span>AI 建议清理</span>
                    <strong>{formatCount(deleteRecommended.length)}</strong>
                    <small>
                      {deleteRecommended.length > 0
                        ? formatBytes(
                            deleteRecommended.reduce(
                              (sum, item) => sum + item.sizeBytes,
                              0,
                            ),
                          )
                        : '尚无建议'}
                    </small>
                  </div>
                </div>
              </section>

              <div className="candidate-list">
                {flatCandidates.map((candidate) => (
                  <CandidateRow
                    key={candidate.id}
                    candidate={candidate}
                    verdict={verdicts[candidate.id]}
                    checked={selectedCandidateIds.includes(candidate.id)}
                    disabled={busy}
                    onToggle={toggleCandidate}
                    onIgnore={handleIgnore}
                  />
                ))}
              </div>

              <div className="selection-dock" data-testid="ai-selection-dock">
                <div className="selection-dock-info">
                  <div className="selection-dock-figure">
                    <strong>{formatBytes(selectedBytes)}</strong>
                    <span>
                      已选 {formatCount(selectedCandidates.length)} 项
                    </span>
                  </div>
                  <div className="selection-dock-mode">
                    <ModeControl
                      value={mode}
                      onChange={setMode}
                      size="small"
                      disabled={busy}
                    />
                  </div>
                </div>
                <div className="selection-dock-actions">
                  <Button
                    type="text"
                    onClick={clearCandidateSelection}
                    disabled={selectedCandidateIds.length === 0 || cleaning}
                  >
                    清空选择
                  </Button>
                  <Button
                    type="primary"
                    icon={<DeleteOutlined />}
                    disabled={selectedCandidateIds.length === 0 || busy}
                    onClick={() => setConfirmOpen(true)}
                    data-testid="ai-open-confirm"
                  >
                    清理所选
                  </Button>
                </div>
              </div>
            </>
          ) : null}

          {largeDirectories.length === 0 && flatCandidates.length === 0 ? (
            <EmptyState
              icon={<FileSearchOutlined />}
              title="没有需要 AI 研判的候选项"
              action={
                <Button
                  loading={scanning}
                  onClick={requestScanFlow}
                >
                  重新扫描
                </Button>
              }
            />
          ) : null}
        </>
      )}

      <CleanConfirmModal
        open={confirmOpen}
        title="确认清理这些 AI 候选？"
        items={confirmItems}
        mode={mode}
        onModeChange={setMode}
        requireAck
        processing={processing}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          void handleConfirm();
        }}
      />

      <CleanResultModal
        open={resultOpen}
        result={result}
        onClose={() => setResultOpen(false)}
      />

      <IgnoredCandidatesModal
        open={ignoredOpen}
        candidates={ignoredCandidates}
        onClose={() => setIgnoredOpen(false)}
        onRestore={(candidateId) => {
          const ignored = ignoredCandidates.find(
            (candidate) => candidate.id === candidateId,
          );
          unignoreCandidate(candidateId);
          message.success(
            ignored?.source === '目录树'
              ? '已恢复；重新打开目录树后可见。'
              : '已恢复到候选项列表。',
          );
        }}
        onRestoreAll={() => {
          restoreAllIgnoredCandidates();
          message.success('已全部恢复；目录树节点会在重新打开目录树时出现。');
        }}
      />

      {treeRoot ? (
        <TreeReviewModal
          key={treeRoot.id}
          root={treeRoot}
          onClose={() => setTreeRoot(null)}
        />
      ) : null}
    </div>
  );
}
