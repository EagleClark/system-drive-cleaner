'use client';

import { useState } from 'react';
import {
  CheckCircleFilled,
  HistoryOutlined,
  RollbackOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { App, Button, Modal } from 'antd';
import { apiOpenRecycleBin } from '../lib/api/cleaner';
import { formatBytes, formatCount, getErrorMessage } from '../lib/format';
import { navigateTo } from '../lib/navigation';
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
  const { message } = App.useApp();
  const [openingRecycleBin, setOpeningRecycleBin] = useState(false);

  if (!result) {
    return null;
  }

  const hasRecycled = result.items.some((item) => item.mode === 'recycle');
  const hasPermanent = result.items.some(
    (item) => item.mode === 'permanent' || item.mode === 'empty_recycle_bin',
  );
  const hasFailures = result.failedCount > 0;
  const failedItems = result.items.filter((item) => item.failedCount > 0);

  const handleOpenRecycleBin = async () => {
    setOpeningRecycleBin(true);
    try {
      await apiOpenRecycleBin();
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setOpeningRecycleBin(false);
    }
  };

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

        {failedItems.length > 0 ? (
          <div className="result-failures">
            <div className="result-failures-head">
              <WarningFilled />
              <span>被跳过的项目（仍保留在列表中，可稍后重试）</span>
            </div>
            <ul className="result-failures-list">
              {failedItems.slice(0, 8).map((item) => (
                <li key={item.id}>
                  <span>{item.title}</span>
                  <strong>跳过 {formatCount(item.failedCount)}</strong>
                </li>
              ))}
              {failedItems.length > 8 ? (
                <li className="result-failures-more">
                  还有 {formatCount(failedItems.length - 8)} 项未列出
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}

        {result.messages.length > 0 ? (
          <div className="result-messages">
            {result.messages.slice(0, 8).map((text, index) => (
              <div key={`${text}-${index}`}>{text}</div>
            ))}
            {result.messages.length > 8 ? (
              <div className="result-messages-more">
                还有 {formatCount(result.messages.length - 8)} 条提示
              </div>
            ) : null}
          </div>
        ) : null}

        {hasRecycled ? (
          <div className="result-recycle-hint">
            <RollbackOutlined />
            <span>
              被移入回收站的内容可以在回收站中还原；确认不再需要后清空回收站即可释放空间。
            </span>
          </div>
        ) : null}

        <div className="result-actions">
          {hasRecycled ? (
            <Button
              icon={<RollbackOutlined />}
              loading={openingRecycleBin}
              onClick={() => {
                void handleOpenRecycleBin();
              }}
              data-testid="open-recycle-bin"
            >
              打开回收站
            </Button>
          ) : null}
          <Button
            icon={<HistoryOutlined />}
            onClick={() => {
              onClose();
              navigateTo('/history');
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
