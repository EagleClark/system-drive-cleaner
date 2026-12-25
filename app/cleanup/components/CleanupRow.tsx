'use client';

import {
  ApartmentOutlined,
  FolderOpenOutlined,
  InfoCircleOutlined,
  LockOutlined,
  RightOutlined,
} from '@ant-design/icons';
import { App, Button, Checkbox, Tooltip } from 'antd';
import { apiRevealPath } from '../../lib/api/cleaner';
import { formatBytes, formatCount, getErrorMessage } from '../../lib/format';
import type { CleanupItem } from '../../lib/types';

export function CleanupRow({
  item,
  checked,
  disabled,
  isAdmin,
  onToggle,
  onTree,
  treeDisabled = false,
  showAi = true,
}: {
  item: CleanupItem;
  checked: boolean;
  disabled: boolean;
  isAdmin: boolean;
  onToggle: (ruleId: string) => void;
  onTree?: (item: CleanupItem) => void;
  treeDisabled?: boolean;
  showAi?: boolean;
}) {
  const { message } = App.useApp();
  const needsAdmin = item.requiresAdmin && !isAdmin;
  const cleanable = item.cleanable && item.exists;

  const revealPath = async (path: string) => {
    try {
      await apiRevealPath(path);
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <div
      className={`rule-row risk-${item.risk}${checked ? ' is-selected' : ''}${
        !item.cleanable ? ' is-manual' : ''
      }`}
      data-testid={`rule-row-${item.ruleId}`}
    >
      <div className="rule-control">
        {item.cleanable ? (
          <Tooltip
            title={
              needsAdmin
                ? '需要管理员权限，重启后可清理'
                : !item.exists
                  ? '当前路径不存在'
                  : ''
            }
          >
            <span className="rule-checkbox-wrap">
              <Checkbox
                checked={checked}
                disabled={disabled || !cleanable || needsAdmin}
                onChange={() => onToggle(item.ruleId)}
                aria-label={`选择 ${item.title}`}
                data-testid={`rule-checkbox-${item.ruleId}`}
              />
            </span>
          </Tooltip>
        ) : (
          <span className="rule-manual-mark" aria-hidden="true">
            <InfoCircleOutlined />
          </span>
        )}
      </div>

      <div className="rule-body">
        <div className="rule-title-line">
          <h3>{item.title}</h3>
          {item.tags.map((tag) => (
            <span className="rule-tag" key={tag}>
              {tag}
            </span>
          ))}
          {needsAdmin ? (
            <span className="rule-lock">
              <LockOutlined /> 需管理员
            </span>
          ) : null}
          {!item.cleanable ? <span className="rule-manual-tag">仅建议</span> : null}
        </div>

        <p className="rule-description">{item.description}</p>

        {showAi ? (
          <div className="rule-ai-line">
            <Button
              size="small"
              className="rule-ai-button"
              icon={<ApartmentOutlined />}
              disabled={!onTree || treeDisabled}
              onClick={() => onTree?.(item)}
              data-testid={`rule-tree-${item.ruleId}`}
            >
              目录树研判
            </Button>
            <span className="rule-ai-pending">需在目录树中逐层研判</span>
          </div>
        ) : null}

        <details className="rule-details">
          <summary>
            <RightOutlined />
            处理建议与路径
          </summary>
          <div className="rule-details-body">
            <p>{item.advice}</p>
            {item.paths.length > 0 ? (
              <div className="rule-paths">
                {item.paths.map((path, index) => (
                  <button
                    key={path}
                    type="button"
                    className="rule-path-button"
                    title="在资源管理器中打开"
                    onClick={() => {
                      void revealPath(path);
                    }}
                    data-testid={`reveal-path-${item.ruleId}-${index}`}
                  >
                    <FolderOpenOutlined />
                    <span>{path}</span>
                  </button>
                ))}
              </div>
            ) : (
              <span className="rule-path-more">没有可自动扫描的路径，请按建议操作。</span>
            )}
          </div>
        </details>
      </div>

      <div className="rule-size">
        <strong>{item.exists ? formatBytes(item.bytes) : '—'}</strong>
        <span>
          {item.exists ? `${formatCount(item.fileCount)} 个文件` : '需系统工具'}
        </span>
      </div>
    </div>
  );
}
