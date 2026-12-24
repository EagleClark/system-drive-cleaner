'use client';

import { DeleteOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { AppLink } from './AppLink';

export function WorkspaceTabs({
  active,
}: {
  active: 'cleanup' | 'ai-review';
}) {
  return (
    <nav className="workspace-tabs" aria-label="清理工作台">
      <AppLink
        href="/cleanup"
        role="tab"
        aria-selected={active === 'cleanup'}
        className={`workspace-tab${active === 'cleanup' ? ' is-active' : ''}`}
        data-testid="workspace-tab-cleanup"
      >
        <DeleteOutlined />
        <span>清理建议</span>
      </AppLink>
      <AppLink
        href="/ai-review"
        role="tab"
        aria-selected={active === 'ai-review'}
        className={`workspace-tab${active === 'ai-review' ? ' is-active' : ''}`}
        data-testid="workspace-tab-ai-review"
      >
        <ThunderboltOutlined />
        <span>AI 研判</span>
      </AppLink>
    </nav>
  );
}
