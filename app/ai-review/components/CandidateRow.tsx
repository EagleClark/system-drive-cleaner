'use client';

import {
  ApartmentOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  ExperimentOutlined,
  FileOutlined,
  FolderOutlined,
  FolderOpenOutlined,
  LoadingOutlined,
  QuestionCircleOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { App, Checkbox } from 'antd';
import { apiRevealPath } from '../../lib/api/cleaner';
import { formatAge, formatBytes, formatCount, getErrorMessage } from '../../lib/format';
import { AI_RISK_LABELS, AI_VERDICT_META } from '../../lib/labels';
import type { AiCandidate, AiVerdict } from '../../lib/types';

function VerdictIcon({ verdict }: { verdict: AiVerdict['verdict'] | 'none' }) {
  if (verdict === 'delete') {
    return <DeleteOutlined />;
  }
  if (verdict === 'keep') {
    return <SafetyCertificateOutlined />;
  }
  if (verdict === 'review') {
    return <QuestionCircleOutlined />;
  }
  return <ClockCircleOutlined />;
}

export function CandidateRow({
  candidate,
  verdict,
  failure,
  checked,
  disabled,
  onToggle,
  onIgnore,
  onAnalyze,
  onExpand,
  analyzing = false,
  aiDisabled = false,
}: {
  candidate: AiCandidate;
  verdict?: AiVerdict;
  failure?: { failedCount: number; at: number };
  checked: boolean;
  disabled: boolean;
  onToggle: (candidateId: string) => void;
  onIgnore: (candidateId: string) => void;
  onAnalyze?: (candidateId: string) => void;
  onExpand?: (candidateId: string) => void;
  analyzing?: boolean;
  aiDisabled?: boolean;
}) {
  const { message } = App.useApp();
  const verdictKey = verdict?.verdict ?? 'none';
  const folderWithoutVerdict = candidate.kind === 'folder' && !verdict;
  const verdictLabel = verdict
    ? AI_VERDICT_META[verdict.verdict].label
    : folderWithoutVerdict
      ? '需在目录树中逐层研判'
      : '等待 AI 研判';

  const openLocation = async () => {
    try {
      await apiRevealPath(candidate.path);
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <div
      className={`candidate-row${checked ? ' is-selected' : ''}`}
      data-testid={`candidate-row-${candidate.id}`}
    >
      <div className="candidate-check">
        <Checkbox
          checked={checked}
          disabled={disabled}
          onChange={() => onToggle(candidate.id)}
          aria-label={`选择 ${candidate.name}`}
          data-testid={`candidate-checkbox-${candidate.id}`}
        />
      </div>

      <div className="candidate-main">
        <div className="candidate-title-line">
          <span className="candidate-kind-icon">
            {candidate.kind === 'folder' ? <FolderOutlined /> : <FileOutlined />}
          </span>
          <h3>{candidate.name}</h3>
          <span
            className={`candidate-source${
              candidate.source === '大目录' ? ' is-large-dir' : ''
            }`}
          >
            {candidate.source}
          </span>
          {failure ? (
            <span
              className="candidate-failure"
              title="上次清理时有项目被占用或无法删除，已保留在此，可再次勾选重试"
            >
              上次跳过 {formatCount(failure.failedCount)} 项
            </span>
          ) : null}
        </div>
        <code className="candidate-path">{candidate.path}</code>
        <div className="candidate-meta">
          <span>{formatBytes(candidate.sizeBytes)}</span>
          <span className="meta-dot" />
          <span>
            {candidate.ageDays > 0
              ? `最近变化 ${formatAge(candidate.ageDays)}前`
              : '最近刚刚变化'}
          </span>
          <span className="meta-dot" />
          <span>{formatCount(candidate.fileCount)} 个文件</span>
        </div>
        <div className="candidate-actions">
          {candidate.kind === 'folder' ? (
            onExpand ? (
              <button
                type="button"
                className="candidate-ai-button"
                disabled={disabled}
                onClick={() => onExpand(candidate.id)}
                data-testid={`candidate-expand-${candidate.id}`}
              >
                <ApartmentOutlined />
                目录树研判
              </button>
            ) : null
          ) : (
            <button
              type="button"
              className="candidate-ai-button"
              disabled={!onAnalyze || aiDisabled || analyzing}
              onClick={() => onAnalyze?.(candidate.id)}
              data-testid={`candidate-analyze-${candidate.id}`}
            >
              {analyzing ? <LoadingOutlined spin /> : <ExperimentOutlined />}
              AI 研判
            </button>
          )}
          <button
            type="button"
            className="candidate-open-button"
            title="在资源管理器中查看"
            onClick={() => {
              void openLocation();
            }}
            data-testid={`candidate-open-${candidate.id}`}
          >
            <FolderOpenOutlined />
            {candidate.kind === 'folder' ? '打开文件夹' : '在文件夹中显示'}
          </button>
          <button
            type="button"
            className="candidate-ignore-button"
            title="不处理这个项目，并从后续候选中隐藏"
            disabled={disabled}
            onClick={() => onIgnore(candidate.id)}
            data-testid={`candidate-ignore-${candidate.id}`}
          >
            <EyeInvisibleOutlined />
            不处理
          </button>
        </div>
      </div>

      <div className={`candidate-verdict verdict-${verdictKey}`}>
        <div className="verdict-head">
          <span className="verdict-label">
            <VerdictIcon verdict={verdictKey} />
            {verdictLabel}
          </span>
          {verdict ? (
            <span className="verdict-confidence">
              置信度 {Math.round(verdict.confidence * 100)}%
            </span>
          ) : null}
        </div>
        {verdict ? (
          <>
            <p className="verdict-reason">{verdict.reason}</p>
            <span className={`verdict-risk verdict-risk-${verdict.risk}`}>
              {AI_RISK_LABELS[verdict.risk]}
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
}
