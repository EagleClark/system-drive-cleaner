'use client';

import { useMemo, useState } from 'react';
import {
  ApartmentOutlined,
  ArrowRightOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  ExperimentOutlined,
  FileSearchOutlined,
  LockOutlined,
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

const PAGE_TITLE = (
  <>
    拿不准的，
    <br />
    交给你的模型。
  </>
);

const PAGE_DESCRIPTION =
  '缓存、日志、安装包会平铺研判；体积较大的目录先进入目录树，由你决定下钻到哪层，再让 AI 逐节点判断。AI 只看到元数据，结论不会自动执行。';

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
          eyebrow="LLM REVIEW"
          title={PAGE_TITLE}
          description={PAGE_DESCRIPTION}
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
        eyebrow="LLM REVIEW"
        title={PAGE_TITLE}
        description={PAGE_DESCRIPTION}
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
        <div className="ai-config-callout reveal">
          <span className="ai-config-icon">
            <SettingOutlined />
          </span>
          <div>
            <strong>
              {!llmReady
                ? configured
                  ? '再填一个 API Key，就可以开始研判'
                  : '配置一个模型接口，就能开始研判'
                : 'AI 研判当前已关闭'}
            </strong>
            <span>
              {!llmReady
                ? configured
                  ? '远程服务通常需要一个 API Key；本地 Ollama 等无需鉴权的接口可以留空。模型配置完整前，候选查找与 AI 研判都不会开启。'
                  : '支持 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、Gemini API 与 Ollama 原生协议。可以先用“获取模型列表”选择模型。'
                : '你可以在设置中重新开启；关闭时不会查找 AI 候选，也不会向任何模型服务发送数据。'}
            </span>
          </div>
          <AppLink href="/settings" className="action-link action-link-ghost">
            去设置 <ArrowRightOutlined />
          </AppLink>
        </div>
      ) : null}

      <div className="ai-privacy-note reveal">
        <LockOutlined />
        <span>
          缓存/旧文件候选来自本地的大小、名称、年龄规则预筛；大目录会进入目录树，由你决定展开到哪一层，AI 每次只研判你点击节点的直接子项。只有点击分析时才会发送文件名、大小、修改时间、文件数量、来源与路径；路径中的用户名会被替换为{' '}
          <code>%USERPROFILE%</code>。大目录只在当前用户目录与 AppData 内查找，不会扫描系统目录或
          Program Files。不会读取或上传文件内容。
        </span>
      </div>

      {!active ? (
        <EmptyState
          icon={<SettingOutlined />}
          title={!llmReady ? '先配置模型，再开启 AI 研判' : 'AI 研判当前已关闭'}
          description={
            !llmReady
              ? '模型配置完整之前，候选查找与模型分析不会运行。请在设置中填写接口地址、选择或填写模型，并配置远程服务所需的 API Key。'
              : '你已在设置中关闭 AI 研判，因此不会查找 AI 候选，也不会向模型发送请求。'
          }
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
          description="模型已就绪。点击查找 AI 候选；只会扫描候选，不会重新扫描清理建议。"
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
                  <div className="panel-kicker">DIRECTORY TREE</div>
                  <h2>
                    <ApartmentOutlined /> 大目录：先下钻，再逐层研判
                  </h2>
                  <p>
                    大目录不会整块交给模型。打开目录树后由你决定展开到哪一层；AI
                    每次只研判你点击节点的直接子项，避免一次分析整棵树。
                  </p>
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
                    <div className="panel-kicker">CACHE &amp; FILES</div>
                    <h2>缓存与旧文件：先让模型排一遍优先级</h2>
                    <p>
                      这些项目由本地大小、名称、年龄规则预筛；点击分析后，模型会给出“清理 / 保留 / 待确认”建议，
                      但不会替你勾选或删除任何内容。
                    </p>
                  </div>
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

              <div className="candidate-list-head reveal">
                <div>
                  <h2>缓存与旧文件</h2>
                  <span>按体积从大到小排列；AI 建议不会自动勾选任何项目</span>
                </div>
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
                    勾选 AI 建议清理项（{deleteRecommended.length}）
                  </Button>
                ) : null}
              </div>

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
              description="当前没有可见候选。如果之前把项目标记为“不处理”，可以在右上角的“不处理清单”中恢复；也可以再扫描一次。"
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

      <div className="ai-disclaimer">
        <ExperimentOutlined />
        <span>
          AI 可能误判，尤其是名称不清晰的项目。任何建议都请结合路径与实际用途确认；清理前仍会二次确认。
        </span>
      </div>

      <CleanConfirmModal
        open={confirmOpen}
        title="确认清理这些 AI 候选？"
        intro="以下项目由你手动选择。模型的建议只是辅助，请确认它们确实不再需要。"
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
