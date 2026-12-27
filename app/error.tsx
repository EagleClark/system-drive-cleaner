'use client';

import { WarningFilled } from '@ant-design/icons';
import { Button } from 'antd';
import { navigateTo } from './lib/navigation';

export default function AppErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const detail = error?.message ?? '';

  return (
    <div className="app-page">
      <section className="panel error-page" role="alert">
        <div className="empty-state-icon is-danger">
          <WarningFilled />
        </div>
        <h1>界面遇到了一点问题</h1>
        <p>
          当前页面渲染失败，但本机上的清理记录与扫描结果没有被修改。可以尝试重新加载；如果反复出现，请重启应用。
        </p>
        {detail ? <code className="error-page-detail">{detail}</code> : null}
        <div className="error-page-actions">
          <Button type="primary" onClick={reset}>
            重试
          </Button>
          <Button
            onClick={() => {
              navigateTo('/');
            }}
          >
            回到空间概览
          </Button>
        </div>
      </section>
    </div>
  );
}
