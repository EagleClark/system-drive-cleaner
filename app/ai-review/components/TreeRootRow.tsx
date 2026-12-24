'use client';

import {
  ApartmentOutlined,
  EyeInvisibleOutlined,
  FolderOpenOutlined,
} from '@ant-design/icons';
import { App, Button } from 'antd';
import { apiRevealPath } from '../../lib/api/cleaner';
import { formatAge, formatBytes, formatCount, getErrorMessage } from '../../lib/format';
import type { AiCandidate } from '../../lib/types';

export function TreeRootRow({
  candidate,
  disabled,
  onOpenTree,
  onIgnore,
}: {
  candidate: AiCandidate;
  disabled: boolean;
  onOpenTree: (candidate: AiCandidate) => void;
  onIgnore: (candidateId: string) => void;
}) {
  const { message } = App.useApp();

  const openLocation = async () => {
    try {
      await apiRevealPath(candidate.path);
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <div className="tree-root-row" data-testid={`tree-root-${candidate.id}`}>
      <span className="tree-root-icon">
        <ApartmentOutlined />
      </span>
      <div className="tree-root-main">
        <div className="tree-root-title">
          <h3>{candidate.name}</h3>
          <span className="candidate-source is-large-dir">大目录</span>
        </div>
        <code className="candidate-path">{candidate.path}</code>
        <div className="candidate-meta">
          <span>{formatBytes(candidate.sizeBytes)}</span>
          <span className="meta-dot" />
          <span>最近变化 {formatAge(candidate.ageDays)}前</span>
          <span className="meta-dot" />
          <span>{formatCount(candidate.fileCount)} 个文件</span>
        </div>
        <div className="candidate-actions">
          <button
            type="button"
            className="candidate-open-button"
            title="在资源管理器中查看"
            onClick={() => {
              void openLocation();
            }}
            data-testid={`tree-open-folder-${candidate.id}`}
          >
            <FolderOpenOutlined />
            打开文件夹
          </button>
          <button
            type="button"
            className="candidate-ignore-button"
            title="不处理这个目录，并从候选中隐藏"
            disabled={disabled}
            onClick={() => onIgnore(candidate.id)}
            data-testid={`tree-root-ignore-${candidate.id}`}
          >
            <EyeInvisibleOutlined />
            不处理
          </button>
        </div>
      </div>
      <div className="tree-root-side">
        <Button
          type="primary"
          icon={<ApartmentOutlined />}
          disabled={disabled}
          onClick={() => onOpenTree(candidate)}
          data-testid={`tree-open-${candidate.id}`}
        >
          打开目录树
        </Button>
        <span>先展开，再让 AI 逐层研判</span>
      </div>
    </div>
  );
}
