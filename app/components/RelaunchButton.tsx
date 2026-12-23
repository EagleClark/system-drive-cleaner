'use client';

import { useState } from 'react';
import { SafetyCertificateOutlined } from '@ant-design/icons';
import { App, Button } from 'antd';
import { apiRelaunchAsAdmin } from '../lib/api/cleaner';
import { getErrorMessage } from '../lib/format';
import { useCleanup } from '../lib/store/cleanup';

export function RelaunchButton({
  block = false,
  size = 'middle',
}: {
  block?: boolean;
  size?: 'small' | 'middle' | 'large';
}) {
  const { message } = App.useApp();
  const isDesktop = useCleanup((state) => state.isDesktop);
  const [loading, setLoading] = useState(false);

  const handleRelaunch = async () => {
    setLoading(true);
    try {
      await apiRelaunchAsAdmin();
    } catch (error) {
      message.error(getErrorMessage(error));
      setLoading(false);
    }
  };

  return (
    <Button
      block={block}
      size={size}
      type="primary"
      ghost
      icon={<SafetyCertificateOutlined />}
      loading={loading}
      disabled={!isDesktop}
      onClick={() => {
        void handleRelaunch();
      }}
      data-testid="relaunch-admin"
    >
      以管理员身份重启
    </Button>
  );
}
