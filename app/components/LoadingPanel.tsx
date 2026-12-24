import type { ReactNode } from 'react';
import { LoadingOutlined } from '@ant-design/icons';

export function LoadingPanel({
  label = '正在读取本机信息…',
  action,
}: {
  label?: string;
  action?: ReactNode;
}) {
  return (
    <div className="loading-panel reveal">
      <LoadingOutlined spin />
      <span>{label}</span>
      {action ? <div className="loading-panel-action">{action}</div> : null}
    </div>
  );
}
