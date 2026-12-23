'use client';

import {
  InfoCircleOutlined,
  LockOutlined,
  RightOutlined,
} from '@ant-design/icons';
import { Checkbox, Tooltip } from 'antd';
import { formatBytes, formatCount } from '../../lib/format';
import type { CleanupItem } from '../../lib/types';

export function CleanupRow({
  item,
  checked,
  disabled,
  isAdmin,
  onToggle,
}: {
  item: CleanupItem;
  checked: boolean;
  disabled: boolean;
  isAdmin: boolean;
  onToggle: (ruleId: string) => void;
}) {
  const needsAdmin = item.requiresAdmin && !isAdmin;
  const cleanable = item.cleanable && item.exists;
  const hiddenPaths = Math.max(0, item.paths.length - 3);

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

        <details className="rule-details">
          <summary>
            <RightOutlined />
            处理建议与路径
          </summary>
          <div className="rule-details-body">
            <p>{item.advice}</p>
            {item.paths.length > 0 ? (
              <div className="rule-paths">
                {item.paths.slice(0, 3).map((path) => (
                  <code key={path}>{path}</code>
                ))}
                {hiddenPaths > 0 ? (
                  <span className="rule-path-more">另有 {hiddenPaths} 个路径</span>
                ) : null}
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
