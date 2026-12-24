'use client';

import { useMemo, useState } from 'react';
import {
  ArrowRightOutlined,
  DeleteOutlined,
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
import { LoadingPanel } from '../components/LoadingPanel';
import { ModeControl } from '../components/ModeControl';
import { PageIntro } from '../components/PageIntro';
import { ScanStrip } from '../components/ScanStrip';
import { formatBytes, formatCount, getErrorMessage } from '../lib/format';
import { isLlmConfigured, isLlmReady, useLlm } from '../lib/store/llm';
import { useCleanup } from '../lib/store/cleanup';
import type { CleanResult, CleanTransport } from '../lib/types';

const PAGE_TITLE = (
  <>
    拿不准的，
    <br />
    交给你的模型。
  </>
);

const PAGE_DESCRIPTION =
  '长期未变化的缓存、日志与安装包会被列为候选。AI 只看到元数据，结论不会自动执行。';

export default function AiReviewPage() {
  const { message } = App.useApp();
  const ready = useCleanup((state) => state.ready);
  const scanning = useCleanup((state) => state.scanning);
  const scanLabel = useCleanup((state) => state.scanLabel);
  const candidates = useCleanup((state) => state.candidates);
  const candidatesLoaded = useCleanup((state) => state.candidatesLoaded);
  const verdicts = useCleanup((state) => state.verdicts);
  const selectedCandidateIds = useCleanup((state) => state.selectedCandidateIds);
  const toggleCandidate = useCleanup((state) => state.toggleCandidate);
  const setCandidateSelection = useCleanup((state) => state.setCandidateSelection);
  const clearCandidateSelection = useCleanup((state) => state.clearCandidateSelection);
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

  const configured = isLlmConfigured(config);
  const llmReady = isLlmReady(config);
  const canAnalyze = llmEnabled && llmReady;

  const analyzedCount = useMemo(
    () => candidates.filter((candidate) => verdicts[candidate.id]).length,
    [candidates, verdicts],
  );
  const deleteRecommended = useMemo(
    () => candidates.filter((candidate) => verdicts[candidate.id]?.verdict === 'delete'),
    [candidates, verdicts],
  );
  const selectedCandidates = useMemo(
    () => candidates.filter((candidate) => selectedCandidateIds.includes(candidate.id)),
    [candidates, selectedCandidateIds],
  );
  const totalCandidateBytes = useMemo(
    () => candidates.reduce((sum, candidate) => sum + candidate.sizeBytes, 0),
    [candidates],
  );

  if (!ready || (scanning && candidates.length === 0)) {
    return (
      <div className="app-page">
        <PageIntro
          eyebrow="LLM REVIEW"
          title={PAGE_TITLE}
          description={PAGE_DESCRIPTION}
        />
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
      const remaining = candidates.length - selectedCandidates.length;
      message.success(
        remaining > 0
          ? `已处理 ${formatCount(selectedCandidates.length)} 项，候选项还剩 ${formatCount(remaining)} 项。`
          : '候选项目已全部处理。',
      );
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="app-page ai-page">
      <PageIntro
        eyebrow="LLM REVIEW"
        title={PAGE_TITLE}
        description={PAGE_DESCRIPTION}
        actions={
          <AppLink
            href="/settings"
            className={`model-chip${canAnalyze ? ' is-ready' : ''}`}
            data-testid="model-chip"
          >
            <span className="model-chip-dot" />
            <span>
              {!llmEnabled
                ? 'AI 研判已关闭'
                : !configured
                  ? '尚未配置模型'
                  : !llmReady
                    ? '还差 API Key'
                    : config.model || '未填写模型'}
            </span>
            <SettingOutlined />
          </AppLink>
        }
      />

      <ScanStrip />

      {!canAnalyze ? (
        <div className="ai-config-callout reveal">
          <span className="ai-config-icon">
            <SettingOutlined />
          </span>
          <div>
            <strong>
              {!llmEnabled
                ? 'AI 研判当前已关闭'
                : configured
                  ? '再填一个 API Key，就可以开始研判'
                  : '配置一个 OpenAI 兼容接口，就能开始研判'}
            </strong>
            <span>
              {!llmEnabled
                ? '你可以在设置中重新开启；关闭时不会向任何模型服务发送数据。'
                : configured
                  ? '远程服务通常需要一个 API Key；本地 Ollama 等无需鉴权的接口可以留空。Key 只保存在本机。'
                  : '支持 DeepSeek、OpenAI 兼容服务，以及 Ollama 等本地模型。API Key 只保存在本机。'}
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
          发送给模型的只有文件名、大小、修改时间、文件数量、来源与路径；路径中的用户名会被替换为{' '}
          <code>%USERPROFILE%</code>。不会读取或上传文件内容。
        </span>
      </div>

      {!candidatesLoaded ? (
        <EmptyState
          icon={<FileSearchOutlined />}
          title="AI 候选列表尚未加载"
          description="应用重启后，候选列表需要在本次运行中重新查找。只会扫描 AI 候选，不会重新扫描清理建议。"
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
      <section className="ai-summary panel reveal">
        <div className="ai-summary-top">
          <div className="ai-summary-copy">
            <div className="panel-kicker">CANDIDATES</div>
            <h2>先让模型替你排一遍优先级</h2>
            <p>
              这些项目要么长期未变化，要么体积较大。模型会给出“清理 / 保留 / 待确认”建议，
              但不会替你勾选或删除任何内容。
            </p>
          </div>
          <Button
            type="primary"
            size="large"
            icon={<ThunderboltOutlined />}
            loading={analyzing}
            disabled={!canAnalyze || busy || candidates.length === 0}
            onClick={() => {
              void handleAnalyze();
            }}
            data-testid="ai-analyze-button"
          >
            {analyzedCount > 0
              ? `重新分析全部 ${candidates.length} 项`
              : `让 AI 分析全部 ${candidates.length} 项`}
          </Button>
        </div>

        <div className="ai-metrics">
          <div className="ai-metric">
            <span>候选项</span>
            <strong>{formatCount(candidates.length)}</strong>
            <small>{formatBytes(totalCandidateBytes)}</small>
          </div>
          <div className="ai-metric">
            <span>已完成研判</span>
            <strong>{formatCount(analyzedCount)}</strong>
            <small>{candidates.length > 0 ? `${Math.round((analyzedCount / candidates.length) * 100)}%` : '—'}</small>
          </div>
          <div className="ai-metric">
            <span>AI 建议清理</span>
            <strong>{formatCount(deleteRecommended.length)}</strong>
            <small>
              {deleteRecommended.length > 0
                ? formatBytes(deleteRecommended.reduce((sum, item) => sum + item.sizeBytes, 0))
                : '尚无建议'}
            </small>
          </div>
        </div>
      </section>

      {candidates.length === 0 ? (
        <EmptyState
          icon={<FileSearchOutlined />}
          title="没有需要 AI 研判的候选项"
          description="当前没有发现长期未变化的大型缓存、日志或旧安装包。也可以再扫描一次。"
          action={
            <Button
              loading={scanning}
              onClick={() => {
                void useCleanup.getState().scanAll();
              }}
            >
              重新扫描
            </Button>
          }
        />
      ) : (
        <>
          <div className="candidate-list-head reveal">
            <div>
              <h2>候选项</h2>
              <span>按体积从大到小排列；AI 建议不会自动勾选任何项目</span>
            </div>
            {deleteRecommended.length > 0 ? (
              <Button
                type="dashed"
                icon={<SafetyCertificateOutlined />}
                disabled={busy}
                onClick={() => setCandidateSelection(deleteRecommended.map((item) => item.id))}
                data-testid="ai-bulk-select"
              >
                勾选 AI 建议清理项（{deleteRecommended.length}）
              </Button>
            ) : null}
          </div>

          <div className="candidate-list">
            {candidates.map((candidate) => (
              <CandidateRow
                key={candidate.id}
                candidate={candidate}
                verdict={verdicts[candidate.id]}
                checked={selectedCandidateIds.includes(candidate.id)}
                disabled={cleaning || processing}
                onToggle={toggleCandidate}
              />
            ))}
          </div>

          <div className="selection-dock" data-testid="ai-selection-dock">
            <div className="selection-dock-info">
              <div className="selection-dock-figure">
                <strong>{formatBytes(selectedBytes)}</strong>
                <span>已选 {formatCount(selectedCandidates.length)} 项</span>
              </div>
              <div className="selection-dock-mode">
                <ModeControl value={mode} onChange={setMode} size="small" disabled={busy} />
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
      )}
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
    </div>
  );
}
