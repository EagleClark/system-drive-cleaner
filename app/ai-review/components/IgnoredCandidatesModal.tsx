'use client';

import { EyeInvisibleOutlined, UndoOutlined } from '@ant-design/icons';
import { Button, Modal } from 'antd';
import { formatAge, formatBytes, formatCount } from '../../lib/format';
import type { AiCandidate } from '../../lib/types';

export function IgnoredCandidatesModal({
  open,
  candidates,
  onClose,
  onRestore,
  onRestoreAll,
}: {
  open: boolean;
  candidates: AiCandidate[];
  onClose: () => void;
  onRestore: (candidateId: string) => void;
  onRestoreAll: () => void;
}) {
  return (
    <Modal
      open={open}
      title="不处理清单"
      centered
      width={720}
      destroyOnHidden
      onCancel={onClose}
      footer={
        <>
          <Button onClick={onClose} data-testid="ignored-close">
            关闭
          </Button>
          <Button
            icon={<UndoOutlined />}
            disabled={candidates.length === 0}
            onClick={onRestoreAll}
            data-testid="ignored-restore-all"
          >
            全部恢复
          </Button>
        </>
      }
    >
      <div data-testid="ignored-modal">
        <p className="ignored-copy">
          这里是你手动标记为“不处理”的项目。它们不会出现在当前候选列表中，也不会被 AI
          分析或勾选清理；重新查找候选后仍会保持忽略。
        </p>

        {candidates.length === 0 ? (
          <div className="ignored-empty">
            <EyeInvisibleOutlined />
            <span>当前没有标记为不处理的项目。</span>
          </div>
        ) : (
          <div className="ignored-list">
            {candidates.map((candidate) => (
              <div className="ignored-item" key={candidate.id}>
                <div className="ignored-item-main">
                  <div className="ignored-item-title">
                    <strong>{candidate.name}</strong>
                    <span className="candidate-source">{candidate.source}</span>
                  </div>
                  <code className="ignored-path">{candidate.path}</code>
                  <div className="ignored-meta">
                    <span>{formatBytes(candidate.sizeBytes)}</span>
                    <span className="meta-dot" />
                    <span>最近变化 {formatAge(candidate.ageDays)}前</span>
                    <span className="meta-dot" />
                    <span>{formatCount(candidate.fileCount)} 个文件</span>
                  </div>
                </div>
                <Button
                  size="small"
                  icon={<UndoOutlined />}
                  onClick={() => onRestore(candidate.id)}
                  data-testid={`ignored-restore-${candidate.id}`}
                >
                  恢复
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
