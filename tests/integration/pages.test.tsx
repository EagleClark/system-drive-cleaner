import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AiReviewPage from '@/app/ai-review/page';
import CleanupPage from '@/app/cleanup/page';
import HistoryPage from '@/app/history/page';
import DashboardPage from '@/app/page';
import SettingsPage from '@/app/settings/page';
import { useLlm } from '@/app/lib/store/llm';
import { prepareDemoState, renderWithAntd } from '../helpers/render';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
}));

beforeEach(async () => {
  await prepareDemoState();
});

describe('空间概览', () => {
  it('显示 C 盘容量、可释放空间与演示警告', () => {
    renderWithAntd(<DashboardPage />);

    expect(screen.getByText('C: 盘空间仪表')).toBeInTheDocument();
    expect(screen.getByTestId('safe-cleanable-bytes')).toHaveTextContent('9.28 GB');
    expect(screen.getByText('本次扫描')).toBeInTheDocument();
    expect(screen.getByText(/还有 3 项/)).toBeInTheDocument();
  });
});

describe('清理建议', () => {
  it('安全项默认勾选，需要管理员权限的项目被锁定', () => {
    renderWithAntd(<CleanupPage />);

    expect(screen.getByTestId('rule-checkbox-user-temp')).toBeChecked();
    expect(screen.getByTestId('rule-checkbox-chrome-cache')).toBeChecked();
    expect(screen.getByTestId('rule-checkbox-windows-temp')).toBeDisabled();
    expect(screen.getByTestId('rule-checkbox-npm-cache')).not.toBeChecked();
    expect(screen.getByTestId('rule-row-hibernation-file')).toHaveTextContent('仅建议');
    expect(screen.getByTestId('selection-dock')).toHaveTextContent('已选 11 项');
  });

  it('谨慎项需要额外确认后才能清理', async () => {
    const user = userEvent.setup();
    renderWithAntd(<CleanupPage />);

    await user.click(screen.getByTestId('rule-checkbox-npm-cache'));
    await user.click(screen.getByTestId('open-confirm'));

    const confirmButton = await screen.findByTestId('confirm-clean');
    expect(confirmButton).toBeDisabled();
    expect(screen.getByTestId('confirm-ack')).toBeInTheDocument();

    await user.click(screen.getByTestId('confirm-ack'));
    expect(confirmButton).toBeEnabled();

    await user.click(confirmButton);

    await waitFor(() => {
      expect(screen.getByTestId('clean-result')).toBeInTheDocument();
    });
    expect(screen.getByText('清理完成')).toBeInTheDocument();
  });
});

describe('AI 研判', () => {
  it('未填写 API Key 时提示配置，填写后可获得建议', async () => {
    const user = userEvent.setup();
    renderWithAntd(<AiReviewPage />);

    expect(screen.getByTestId('ai-analyze-button')).toBeDisabled();
    expect(screen.getByText(/再填一个 API Key/)).toBeInTheDocument();

    useLlm.getState().updateConfig({ apiKey: 'sk-test' });

    await waitFor(() => {
      expect(screen.getByTestId('ai-analyze-button')).toBeEnabled();
    });

    await user.click(screen.getByTestId('ai-analyze-button'));

    await waitFor(() => {
      expect(screen.getAllByText('建议清理').length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId('ai-bulk-select')).toBeInTheDocument();
  });
});

describe('清理记录与设置', () => {
  it('展示历史记录统计', () => {
    renderWithAntd(<HistoryPage />);
    expect(screen.getByTestId('history-list')).toBeInTheDocument();
    expect(screen.getByText('用户临时文件')).toBeInTheDocument();
    expect(screen.getByTestId('clear-history')).toBeEnabled();
  });

  it('设置页输入会立即写入本机存储', async () => {
    const user = userEvent.setup();
    renderWithAntd(<SettingsPage />);

    expect(screen.getByTestId('llm-endpoint')).toHaveValue('https://api.deepseek.com/v1');
    expect(screen.getByTestId('llm-test-button')).toBeDisabled();

    await user.type(screen.getByTestId('llm-api-key'), 'sk-local-test');

    await waitFor(() => {
      expect(screen.getByTestId('llm-test-button')).toBeEnabled();
    });

    const stored = JSON.parse(window.localStorage.getItem('drivetidy-llm') ?? '{}');
    expect(stored.config.apiKey).toBe('sk-local-test');
  });
});
