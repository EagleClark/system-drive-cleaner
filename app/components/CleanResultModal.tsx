'use client';

import { CheckCircleFilled, HistoryOutlined, WarningFilled } from '@ant-design/icons';
import { Button, Modal } from 'antd';
import { useRouter } from 'next/navigation';
import { formatBytes, formatCount } from '../lib/format';
import type { CleanResult } from '../lib/types';

export function CleanResultModal({
  open,
  result,
  onClose,
}: {
  open: boolean;
  result: CleanResult | null;
  onClose: () => void;
}) {
  const router = useRouter();

  if (!result) {
    return null;
  }

  const hasRecycled = result.items.some((item) => item.mode === 'recycle');
  const hasPermanent = result.items.some(
    (item) => item.mode === 'permanent' || item.mode === 'empty_recycle_bin',
  );
  const hasFailures = result.failedCount > 0;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      centered
      width={580}
      title={hasFailures ? '清理已执行，但有项目被跳过' : '清理完成'}
    >
      <div className="result-modal" data-testid="clean-result">
        <div className={`result-icon${hasFailures ? ' is-warning' : ''}`}>
          {hasFailures ? <WarningFilled /> : <CheckCircleFilled />}
        </div>
        <div className="result-figure">
          <strong>{formatBytes(result.bytes)}</strong>
          <span>
            {hasPermanent && !hasRecycled && !hasFailures
              ? '已释放空间'
              : '已处理的内容'}
          </span>
        </div>
        <p className="result-summary">
          共处理 {formatCount(result.items.length)} 项、{formatCount(result.fileCount)}{' '}
          个文件。
          {hasRecycled
            ? ' 移入回收站的清理项会在清空回收站后释放空间。'
            : ''}
          {hasFailures
            ? ` 有 ${formatCount(result.failedCount)} 个文件或目录被占用、无权限或已不存在，已自动跳过。`
            : ''}
        </p>

        {result.messages.length > 0 ? (
          <div className="result-messages">
            {result.messages.slice(0, 8).map((message, index) => (
              <div key={`${message}-${index}`}>{message}</div>
            ))}
          </div>
        ) : null}

        <div className="result-actions">
          <Button
            icon={<HistoryOutlined />}
            onClick={() => {
              onClose();
              router.push('/history');
            }}
          >
            查看清理记录
          </Button>
          <Button type="primary" onClick={onClose} data-testid="result-done">
            完成
          </Button>
        </div>
      </div>
    </Modal>
  );
}
