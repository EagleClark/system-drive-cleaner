'use client';

import {
  ClockCircleOutlined,
  DeleteOutlined,
  FileOutlined,
  FolderOutlined,
  FolderOpenOutlined,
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
  checked,
  disabled,
  onToggle,
}: {
  candidate: AiCandidate;
  verdict?: AiVerdict;
  checked: boolean;
  disabled: boolean;
  onToggle: (candidateId: string) => void;
}) {
  const { message } = App.useApp();
  const verdictKey = verdict?.verdict ?? 'none';
  const verdictLabel = verdict
    ? AI_VERDICT_META[verdict.verdict].label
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
          <span className="candidate-source">{candidate.source}</span>
        </div>
        <code className="candidate-path">{candidate.path}</code>
        <div className="candidate-meta">
          <span>{formatBytes(candidate.sizeBytes)}</span>
          <span className="meta-dot" />
          <span>最近变化 {formatAge(candidate.ageDays)}前</span>
          <span className="meta-dot" />
          <span>{formatCount(candidate.fileCount)} 个文件</span>
        </div>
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
      </div>

      <div className={`candidate-verdict verdict-${verdictKey}`}>
        <div className="verdict-head">
          <span className="verdict-label">
            <VerdictIcon verdict={verdictKey} />
            {verdictLabel}
          </span>
          {verdict ? (
            <span className="verdict-confidence">
              {Math.round(verdict.confidence * 100)}% 置信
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
        ) : (
          <p className="verdict-reason is-muted">
            可让模型给出建议，或直接根据路径自行判断。
          </p>
        )}
      </div>
    </div>
  );
}
