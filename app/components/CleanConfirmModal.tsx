'use client';

import { useState } from 'react';
import {
  DeleteOutlined,
  ExclamationCircleFilled,
  InfoCircleOutlined,
  LoadingOutlined,
  RollbackOutlined,
} from '@ant-design/icons';
import { Button, Checkbox, Modal } from 'antd';
import { formatBytes, formatCount } from '../lib/format';
import type { CleanTransport, RiskLevel } from '../lib/types';
import { ModeControl } from './ModeControl';
import { RiskBadge } from './RiskBadge';

export interface ConfirmCleanItem {
  id: string;
  title: string;
  bytes: number;
  fileCount: number;
  risk?: RiskLevel;
}

export function CleanConfirmModal({
  open,
  title,
  items,
  mode,
  onModeChange,
  requireAck,
  processing,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  items: ConfirmCleanItem[];
  mode: CleanTransport;
  onModeChange: (mode: CleanTransport) => void;
  requireAck: boolean;
  processing: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      onCancel={processing ? undefined : onCancel}
      title={title}
      centered
      width={640}
      mask={{ closable: !processing }}
      closable={!processing}
      footer={null}
      styles={{ body: { paddingTop: 8 } }}
    >
      {open ? (
        <ConfirmBody
          key={`${mode}:${items.map((item) => item.id).join(',')}`}
          items={items}
          mode={mode}
          onModeChange={onModeChange}
          requireAck={requireAck}
          processing={processing}
          error={error ?? null}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />
      ) : null}
    </Modal>
  );
}

function ConfirmBody({
  items,
  mode,
  onModeChange,
  requireAck,
  processing,
  error,
  onCancel,
  onConfirm,
}: {
  items: ConfirmCleanItem[];
  mode: CleanTransport;
  onModeChange: (mode: CleanTransport) => void;
  requireAck: boolean;
  processing: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0);
  const totalFiles = items.reduce((sum, item) => sum + item.fileCount, 0);
  const includesRecycleBin = items.some((item) => item.id === 'recycle-bin');
  const confirmDisabled = processing || (requireAck && !acknowledged);

  return (
    <div className="confirm-modal">
        <div className="confirm-totals">
          <div>
            <span className="confirm-totals-label">
              {mode === 'permanent' ? '将永久删除' : '将移入回收站'}
            </span>
            <strong>{formatBytes(totalBytes)}</strong>
          </div>
          <div>
            <span className="confirm-totals-label">项目 / 文件</span>
            <strong>
              {formatCount(items.length)} 项 · {formatCount(totalFiles)} 个文件
            </strong>
          </div>
        </div>

        <div className="confirm-items" role="list">
          {items.map((item) => (
            <div className="confirm-item" role="listitem" key={item.id}>
              <div className="confirm-item-main">
                <span>{item.title}</span>
                {item.risk ? <RiskBadge risk={item.risk} compact /> : null}
              </div>
              <span className="confirm-item-size">{formatBytes(item.bytes)}</span>
            </div>
          ))}
        </div>

        <div className="confirm-mode-row">
          <div>
            <div className="confirm-mode-label">清理方式</div>
            <div className="confirm-mode-hint">
              {mode === 'permanent'
                ? '永久删除不可恢复，需要勾选确认。'
                : '移入回收站，可在清空回收站前恢复。'}
            </div>
          </div>
          <ModeControl value={mode} onChange={onModeChange} disabled={processing} />
        </div>

        {mode === 'permanent' ? (
          <div className="confirm-warning confirm-warning-danger">
            <ExclamationCircleFilled />
            <span>永久删除：文件不会进入回收站，删除后无法恢复，并会立即释放空间。</span>
          </div>
        ) : (
          <div className="confirm-warning confirm-warning-info">
            <InfoCircleOutlined />
            <span>
              移入回收站：需要清空回收站后才会真正释放空间；超过回收站容量的文件可能被 Windows
              直接永久删除。
            </span>
          </div>
        )}

        {includesRecycleBin ? (
          <div className="confirm-warning confirm-warning-danger">
            <RollbackOutlined />
            <span>所选内容包含“回收站”，它始终会被彻底清空，不受清理方式影响。</span>
          </div>
        ) : null}

        {requireAck ? (
          <div
            className={`confirm-ack-panel${acknowledged ? ' is-checked' : ''}`}
            data-testid="confirm-ack-panel"
          >
            <div className="confirm-ack-head">
              <span className="confirm-required-badge">必填</span>
              <span>清理前必须勾选确认</span>
            </div>
            <Checkbox
              className="confirm-ack"
              checked={acknowledged}
              disabled={processing}
              aria-required="true"
              onChange={(event) => setAcknowledged(event.target.checked)}
              data-testid="confirm-ack"
            >
              我已确认这些项目不再需要，并理解上述后果。
            </Checkbox>
          </div>
        ) : null}

        {processing ? (
          <div className="confirm-processing" role="status">
            <LoadingOutlined spin />
            <span>
              {mode === 'recycle'
                ? '正在移入回收站，文件较多时可能需要一点时间，请勿关闭窗口。'
                : '正在永久删除，请勿关闭窗口。较大的文件夹可能需要一点时间。'}
            </span>
          </div>
        ) : null}

        {error ? (
          <div className="confirm-error" role="alert" data-testid="confirm-error">
            <ExclamationCircleFilled />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="confirm-footer">
          <Button onClick={onCancel} disabled={processing}>
            取消
          </Button>
          <Button
            type="primary"
            danger={mode === 'permanent'}
            icon={mode === 'permanent' ? <DeleteOutlined /> : <RollbackOutlined />}
            loading={processing}
            disabled={confirmDisabled}
            onClick={onConfirm}
            data-testid="confirm-clean"
          >
            {mode === 'permanent'
              ? `永久删除 ${items.length} 项`
              : `移入回收站 ${items.length} 项`}
          </Button>
        </div>
    </div>
  );
}
