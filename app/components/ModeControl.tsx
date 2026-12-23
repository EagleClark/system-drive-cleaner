'use client';

import { DeleteOutlined, RollbackOutlined } from '@ant-design/icons';
import { Segmented } from 'antd';
import type { CleanTransport } from '../lib/types';

export function ModeControl({
  value,
  onChange,
  size = 'middle',
  disabled = false,
}: {
  value: CleanTransport;
  onChange?: (value: CleanTransport) => void;
  size?: 'small' | 'middle' | 'large';
  disabled?: boolean;
}) {
  return (
    <Segmented<CleanTransport>
      className="mode-control"
      size={size}
      value={value}
      disabled={disabled}
      onChange={(next) => onChange?.(next)}
      options={[
        {
          value: 'permanent',
          label: '永久删除',
          icon: <DeleteOutlined />,
        },
        {
          value: 'recycle',
          label: '移入回收站',
          icon: <RollbackOutlined />,
        },
      ]}
    />
  );
}
