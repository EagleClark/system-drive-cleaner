import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AboutPage from '@/app/about/page';
import CleanupPage from '@/app/cleanup/page';
import HistoryPage from '@/app/history/page';
import DashboardPage from '@/app/page';
import SettingsPage from '@/app/settings/page';
import { useLlm } from '@/app/lib/store/llm';
import { resetCleanupStore, useCleanup } from '@/app/lib/store/cleanup';
import { useSettings } from '@/app/lib/store/settings';
import { useUpdate } from '@/app/lib/store/update';
import type { UpdateInfo } from '@/app/lib/types';
import { navigateTo } from '@/app/lib/navigation';
import { prepareDemoState, renderWithAntd } from '../helpers/render';

const { routerReplace } = vi.hoisted(() => ({ routerReplace: vi.fn() }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({
    push: vi.fn(),
    replace: routerReplace,
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
}));

vi.mock('@/app/lib/navigation', () => ({
  navigateTo: vi.fn(),
}));

beforeEach(async () => {
  await prepareDemoState();
});

describe('空间概览', () => {
  it('显示 C 盘容量、可释放空间与演示警告', () => {
    renderWithAntd(<DashboardPage />);

    expect(screen.getByText('C: 盘空间')).toBeInTheDocument();
    expect(screen.getByTestId('safe-cleanable-bytes')).toHaveTextContent('10.5 GB');
    expect(screen.getByText('本次扫描')).toBeInTheDocument();
    expect(screen.getByText(/还有 3 项/)).toBeInTheDocument();
    expect(screen.getByText(/AI 研判未开启/)).toBeInTheDocument();
  });

  it('扫描进行中会自动进入清理建议页', async () => {
    vi.mocked(navigateTo).mockClear();
    useCleanup.setState({
      scanning: true,
      scanStatus: 'running',
      report: null,
    });

    renderWithAntd(<DashboardPage />);

    await waitFor(() => {
      expect(navigateTo).toHaveBeenCalledWith('/cleanup');
    });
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
    expect(screen.getByTestId('selection-dock')).toHaveTextContent('已选 12 项');
    expect(screen.getByTestId('candidate-checkbox-demo-large-1')).toBeChecked();
    expect(screen.getByTestId('candidate-checkbox-demo-large-2')).not.toBeChecked();
    expect(screen.queryByTestId('rule-tree-hibernation-file')).not.toBeInTheDocument();
    expect(screen.getByTestId('rule-tree-user-temp')).toBeInTheDocument();
  });

  it('可以按关键词搜索清理项目并在清空后恢复', async () => {
    const user = userEvent.setup();
    renderWithAntd(<CleanupPage />);

    expect(screen.getByTestId('rule-row-chrome-cache')).toBeInTheDocument();
    expect(screen.getByTestId('rule-row-firefox-cache')).toBeInTheDocument();

    await user.type(screen.getByTestId('cleanup-search'), 'Chrome');
    expect(screen.getByTestId('rule-row-chrome-cache')).toBeInTheDocument();
    expect(screen.queryByTestId('rule-row-firefox-cache')).not.toBeInTheDocument();

    await user.type(screen.getByTestId('cleanup-search'), '不存在的关键词');
    expect(screen.getByText('没有匹配的项目')).toBeInTheDocument();

    await user.clear(screen.getByTestId('cleanup-search'));
    expect(screen.getByTestId('rule-row-firefox-cache')).toBeInTheDocument();
  });

  it('顶部筛选可以按风险、大文件、AI 候选和规则项切换', async () => {
    const user = userEvent.setup();
    useLlm.getState().updateConfig({ apiKey: 'sk-filter-test' });
    renderWithAntd(<CleanupPage />);
    await useCleanup.getState().scanOnlyCandidates();
    await waitFor(
      () => {
        expect(screen.getByTestId('candidate-row-demo-cand-1')).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );

    await user.click(screen.getByTestId('cleanup-filter-large-files'));
    expect(screen.getByTestId('candidate-row-demo-large-1')).toBeInTheDocument();
    expect(screen.queryByTestId('rule-row-user-temp')).not.toBeInTheDocument();
    expect(screen.queryByTestId('candidate-row-demo-cand-1')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('cleanup-filter-ai-candidates'));
    expect(screen.getByTestId('candidate-row-demo-cand-1')).toBeInTheDocument();
    expect(screen.queryByTestId('candidate-row-demo-large-1')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('cleanup-filter-rules'));
    expect(screen.getByTestId('rule-row-user-temp')).toBeInTheDocument();
    expect(screen.queryByTestId('candidate-row-demo-cand-1')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('cleanup-filter-safe'));
    expect(screen.getByTestId('rule-checkbox-user-temp')).toBeInTheDocument();
    expect(screen.queryByTestId('rule-checkbox-npm-cache')).not.toBeInTheDocument();
    expect(screen.getByTestId('candidate-checkbox-demo-large-1')).toBeInTheDocument();
  });

  it('谨慎项需要额外确认后才能清理', async () => {
    const user = userEvent.setup();
    renderWithAntd(<CleanupPage />);

    await user.click(screen.getByTestId('rule-checkbox-npm-cache'));
    await user.click(screen.getByTestId('open-confirm'));

    const confirmButton = await screen.findByTestId('confirm-clean');
    expect(confirmButton).toBeDisabled();
    expect(screen.getByTestId('confirm-ack')).toBeInTheDocument();
    expect(screen.getByTestId('confirm-ack-panel')).toBeInTheDocument();
    expect(screen.getByText('必填')).toBeInTheDocument();

    await user.click(screen.getByTestId('confirm-ack'));
    expect(confirmButton).toBeEnabled();

    await user.click(confirmButton);

    await waitFor(() => {
      expect(screen.getByTestId('clean-result')).toBeInTheDocument();
    });
    expect(screen.getByText('清理完成')).toBeInTheDocument();
  });

  it('可以按风险大类一键全选与取消', async () => {
    const user = userEvent.setup();
    renderWithAntd(<CleanupPage />);

    await user.click(screen.getByTestId('select-group-caution'));
    expect(screen.getByTestId('rule-checkbox-npm-cache')).toBeChecked();
    expect(screen.getByTestId('rule-checkbox-recycle-bin')).toBeChecked();
    expect(screen.getByTestId('rule-checkbox-windows-update-cache')).toBeDisabled();

    await user.click(screen.getByTestId('clear-group-caution'));
    expect(screen.getByTestId('rule-checkbox-npm-cache')).not.toBeChecked();
    expect(screen.getByTestId('rule-checkbox-recycle-bin')).not.toBeChecked();
    expect(screen.getByTestId('rule-checkbox-user-temp')).toBeChecked();
  });

  it('建议先确认的规则项通过目录树研判', async () => {
    const user = userEvent.setup();
    useLlm.getState().updateConfig({ apiKey: 'sk-rule-test' });
    renderWithAntd(<CleanupPage />);

    await user.click(screen.getByTestId('rule-tree-npm-cache'));
    expect(await screen.findByTestId('tree-review')).toBeInTheDocument();
    expect(screen.getByTestId('tree-node-rule-tree:npm-cache')).toBeInTheDocument();
    expect(screen.queryByTestId('tree-select-rule-tree:npm-cache')).not.toBeInTheDocument();
    expect(screen.getByTestId('tree-clean-selected')).toBeInTheDocument();

    await waitFor(
      () => {
        expect(
          screen.getByTestId('tree-node-demo-rule-npm-cache-0'),
        ).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );
    expect(
      screen.getByTestId('tree-select-demo-rule-npm-cache-0'),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId('tree-analyze-rule-tree:npm-cache'));
    await waitFor(
      () => {
        expect(
          screen.getByTestId('tree-node-demo-rule-npm-cache-0'),
        ).toHaveTextContent('需要确认');
      },
      { timeout: 3_000 },
    );
    await user.click(screen.getByTestId('tree-close'));
  });

  it('规则类别树的节点可以勾选并清理', async () => {
    const user = userEvent.setup();
    renderWithAntd(<CleanupPage />);
    const beforeBytes =
      useCleanup
        .getState()
        .report?.items.find((item) => item.ruleId === 'npm-cache')?.bytes ?? 0;

    await user.click(screen.getByTestId('rule-tree-npm-cache'));
    expect(await screen.findByTestId('tree-review')).toBeInTheDocument();
    await waitFor(
      () => {
        expect(
          screen.getByTestId('tree-node-demo-rule-npm-cache-0'),
        ).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );

    await user.click(screen.getByTestId('tree-select-demo-rule-npm-cache-0'));
    await user.click(screen.getByTestId('tree-clean-selected'));
    await user.click(await screen.findByTestId('confirm-ack'));
    await user.click(screen.getByTestId('confirm-clean'));

    await waitFor(
      () => {
        expect(screen.getByTestId('clean-result')).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );
    expect(
      screen.queryByTestId('tree-node-demo-rule-npm-cache-0'),
    ).not.toBeInTheDocument();
    expect(
      useCleanup
        .getState()
        .report?.items.find((item) => item.ruleId === 'npm-cache')?.bytes ?? 0,
    ).toBeLessThan(beforeBytes);
  });

  it('回收站类别树保持只读，避免误删回收站目录', async () => {
    const user = userEvent.setup();
    renderWithAntd(<CleanupPage />);

    await user.click(screen.getByTestId('rule-tree-recycle-bin'));
    expect(await screen.findByTestId('tree-review')).toBeInTheDocument();
    await waitFor(
      () => {
        expect(
          screen.getByTestId('tree-node-demo-rule-recycle-bin-0'),
        ).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );
    expect(
      screen.queryByTestId('tree-select-demo-rule-recycle-bin-0'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('tree-clean-selected'),
    ).not.toBeInTheDocument();
    await user.click(screen.getByTestId('tree-close'));
  });

  it('规则项与 AI 候选可以在同一个确认流程中清理', async () => {
    const user = userEvent.setup();
    useLlm.getState().updateConfig({ apiKey: 'sk-mixed-test' });
    renderWithAntd(<CleanupPage />);

    await useCleanup.getState().scanOnlyCandidates();
    await waitFor(
      () => {
        expect(
          screen.getByTestId('candidate-checkbox-demo-cand-1'),
        ).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );
    await user.click(screen.getByTestId('select-group-caution'));
    expect(screen.getByTestId('candidate-checkbox-demo-cand-1')).toBeChecked();
    expect(screen.getByTestId('rule-checkbox-npm-cache')).toBeChecked();
    await user.click(screen.getByTestId('clear-group-caution'));
    expect(screen.getByTestId('candidate-checkbox-demo-cand-1')).not.toBeChecked();
    expect(screen.getByTestId('rule-checkbox-npm-cache')).not.toBeChecked();

    await user.click(screen.getByTestId('candidate-checkbox-demo-cand-1'));
    await user.click(screen.getByTestId('open-confirm'));
    await user.click(await screen.findByTestId('confirm-ack'));
    await user.click(screen.getByTestId('confirm-clean'));

    await waitFor(
      () => {
        expect(screen.getByTestId('clean-result')).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );
    expect(
      useCleanup
        .getState()
        .candidates.some((candidate) => candidate.id === 'demo-cand-1'),
    ).toBe(false);
    expect(
      useCleanup
        .getState()
        .report?.items.find((item) => item.ruleId === 'user-temp')?.exists,
    ).toBe(false);
    expect(useCleanup.getState().history[0]?.source).toBe('mixed');
  });
});

describe('AI 研判', () => {
  it('模型未配置时保持关闭，配置后可查找候选并研判', async () => {
    const user = userEvent.setup();
    renderWithAntd(<CleanupPage />);

    expect(screen.queryByTestId('cleanup-ai-analyze-all')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-chip')).toHaveTextContent('还差 API Key');
    expect(useCleanup.getState().candidatesLoaded).toBe(true);

    await useCleanup.getState().scanOnlyCandidates();
    expect(useCleanup.getState().scanning).toBe(false);
    expect(useCleanup.getState().error).toMatch(/配置并启用 AI 模型/);
    useCleanup.getState().clearError();

    useLlm.getState().updateConfig({ apiKey: 'sk-test' });

    await waitFor(() => {
      expect(screen.getByTestId('ai-scan-candidates')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('ai-scan-candidates'));
    await waitFor(
      () => {
        expect(screen.getByTestId('cleanup-ai-analyze-all')).toBeEnabled();
      },
      { timeout: 3_000 },
    );

    await user.click(screen.getByTestId('cleanup-ai-analyze-all'));

    await waitFor(() => {
      expect(screen.getAllByText('建议清理').length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId('cleanup-ai-select')).toBeInTheDocument();
    expect(useCleanup.getState().verdicts['demo-cand-1']).toBeTruthy();
    expect(useCleanup.getState().verdicts['demo-cand-8']).toBeUndefined();
  });

  it('单文件候选直接研判，文件夹候选先打开目录树', async () => {
    const user = userEvent.setup();
    useLlm.getState().updateConfig({ apiKey: 'sk-folder-test' });
    renderWithAntd(<CleanupPage />);

    await useCleanup.getState().scanOnlyCandidates();
    await waitFor(
      () => {
        expect(screen.getByTestId('candidate-row-demo-cand-1')).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );

    expect(screen.getByTestId('candidate-analyze-demo-cand-1')).toBeInTheDocument();
    expect(screen.queryByTestId('candidate-analyze-demo-cand-8')).not.toBeInTheDocument();
    expect(screen.getByTestId('candidate-expand-demo-cand-8')).toHaveTextContent(
      '目录树研判',
    );

    await user.click(screen.getByTestId('candidate-analyze-demo-cand-1'));
    await waitFor(
      () => {
        expect(screen.getByTestId('candidate-row-demo-cand-1')).toHaveTextContent(
          '建议清理',
        );
      },
      { timeout: 3_000 },
    );
    expect(useCleanup.getState().verdicts['demo-cand-1']).toBeTruthy();

    await user.click(screen.getByTestId('candidate-expand-demo-cand-8'));
    expect(await screen.findByTestId('tree-review')).toBeInTheDocument();
    expect(await screen.findByTestId('tree-analyze-demo-cand-8')).toBeInTheDocument();
    expect(useCleanup.getState().verdicts['demo-cand-8']).toBeUndefined();
    await user.click(screen.getByTestId('tree-close'));
  });

  it('可以标记不处理并在不处理清单中恢复', async () => {
    const user = userEvent.setup();
    useLlm.getState().updateConfig({ apiKey: 'sk-test' });
    renderWithAntd(<CleanupPage />);

    const scanButton = await screen.findByTestId('ai-scan-candidates');
    await user.click(scanButton);
    await waitFor(
      () => {
        expect(screen.getByTestId('candidate-ignore-demo-cand-1')).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );

    await user.click(screen.getByTestId('candidate-ignore-demo-cand-1'));
    expect(screen.queryByTestId('candidate-row-demo-cand-1')).not.toBeInTheDocument();
    expect(useCleanup.getState().ignoredCandidates).toHaveLength(1);
    expect(
      window.localStorage.getItem('drivetidy-ignored-candidates'),
    ).toContain('demo-cand-1');
    expect(screen.getByTestId('ai-open-ignored')).toHaveTextContent('不处理清单（1）');

    await useCleanup.getState().scanOnlyCandidates();
    await waitFor(() => {
      expect(screen.getByTestId('cleanup-ai-analyze-all')).toBeEnabled();
    });
    expect(screen.queryByTestId('candidate-row-demo-cand-1')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('ai-open-ignored'));
    expect(screen.getByTestId('ignored-modal')).toHaveTextContent(
      'Windows11_23H2_Chinese_x64.iso',
    );
    await user.click(screen.getByTestId('ignored-restore-demo-cand-1'));
    expect(screen.getByTestId('candidate-row-demo-cand-1')).toBeInTheDocument();
    await user.click(screen.getByTestId('ignored-close'));
    expect(useCleanup.getState().ignoredCandidates).toHaveLength(0);
  });

  it('可以在目录树中下钻并单独研判节点', async () => {
    const user = userEvent.setup();
    useLlm.getState().updateConfig({ apiKey: 'sk-tree-test' });
    renderWithAntd(<CleanupPage />);

    const scanButton = await screen.findByTestId('ai-scan-candidates');
    await user.click(scanButton);
    await waitFor(
      () => {
        expect(screen.getByTestId('candidate-row-demo-cand-8')).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );

    await user.click(screen.getByTestId('candidate-expand-demo-cand-8'));
    expect(await screen.findByTestId('tree-review')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('tree-node-demo-tree-hf')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('tree-analyze-demo-cand-8'));
    await waitFor(
      () => {
        expect(screen.getByTestId('tree-node-demo-tree-hf')).toHaveTextContent(
          '建议清理',
        );
      },
      { timeout: 3_000 },
    );

    await waitFor(() => {
      expect(screen.getByTestId('tree-ignore-demo-tree-torch')).toBeEnabled();
    });
    await user.click(screen.getByTestId('tree-ignore-demo-tree-torch'));
    expect(screen.queryByTestId('tree-node-demo-tree-torch')).not.toBeInTheDocument();
    expect(screen.getByTestId('ai-open-ignored')).toHaveTextContent('不处理清单（1）');
  });
});

describe('清理记录与设置', () => {
  it('展示历史记录统计', () => {
    renderWithAntd(<HistoryPage />);
    expect(screen.getByTestId('history-list')).toBeInTheDocument();
    expect(screen.getByText('用户临时文件')).toBeInTheDocument();
    expect(screen.getByTestId('clear-history')).toBeEnabled();
  });

  it('模型设置未保存时不写入，保存后才生效', async () => {
    const user = userEvent.setup();
    const first = renderWithAntd(<SettingsPage />);

    expect(screen.getByTestId('llm-endpoint')).toHaveValue('https://api.deepseek.com/v1');
    expect(screen.getByTestId('llm-protocol')).toBeInTheDocument();
    expect(screen.queryByText('常用接口')).not.toBeInTheDocument();
    expect(screen.getByTestId('llm-test-button')).toBeDisabled();
    expect(screen.getByTestId('llm-enabled')).toBeDisabled();

    await user.type(screen.getByTestId('llm-api-key'), 'sk-local-test');
    expect(
      JSON.parse(window.localStorage.getItem('drivetidy-llm') ?? '{}').config
        ?.apiKey,
    ).not.toBe('sk-local-test');

    await waitFor(() => {
      expect(screen.getByTestId('llm-test-button')).toBeEnabled();
      expect(screen.getByTestId('llm-enabled')).not.toBeDisabled();
    });

    first.unmount();
    renderWithAntd(<SettingsPage />);
    expect(screen.getByTestId('llm-api-key')).toHaveValue('');
    expect(screen.getByTestId('llm-save-settings')).toBeDisabled();

    await user.type(screen.getByTestId('llm-api-key'), 'sk-local-test');
    await user.click(screen.getByTestId('llm-save-settings'));

    const stored = JSON.parse(window.localStorage.getItem('drivetidy-llm') ?? '{}');
    expect(stored.config.apiKey).toBe('sk-local-test');
  });

  it('设置页可以获取模型列表', async () => {
    const user = userEvent.setup();
    renderWithAntd(<SettingsPage />);

    expect(screen.getByTestId('llm-fetch-models')).toBeEnabled();
    await user.click(screen.getByTestId('llm-fetch-models'));

    await waitFor(() => {
      expect(screen.getByTestId('llm-model-picker')).toBeInTheDocument();
      expect(screen.getByText('全选（4）')).toBeInTheDocument();
    });
    await user.click(screen.getByText('deepseek-reasoner'));
    await user.click(screen.getByTestId('llm-save-models'));
    await user.click(screen.getByTestId('llm-save-settings'));

    await waitFor(() => {
      expect(useLlm.getState().modelOptions).toEqual([
        'deepseek-chat',
        'deepseek-reasoner',
      ]);
    });
    expect(screen.getByText(/已把 2 个模型加入列表/)).toBeInTheDocument();
  });

  it('设置与关于页面内容分离', () => {
    const settings = renderWithAntd(<SettingsPage />);
    expect(settings.queryByText('许可证与使用边界')).not.toBeInTheDocument();
    expect(settings.queryByTestId('open-repository')).not.toBeInTheDocument();
    settings.unmount();

    renderWithAntd(<AboutPage />);
    expect(screen.getAllByText('C: 删删乐').length).toBeGreaterThan(0);
    expect(screen.getByText(/C-Drive PurgePop/)).toBeInTheDocument();
    expect(screen.getAllByText(/%LOCALAPPDATA%\\PurgePop/).length).toBeGreaterThan(0);
    expect(
      screen.getByText(/%LOCALAPPDATA%\\PurgePop\\exclusions\.json/),
    ).toBeInTheDocument();
    expect(screen.getByText('隐私与数据')).toBeInTheDocument();
    expect(screen.getByText('许可证与使用边界')).toBeInTheDocument();
    expect(screen.getByTestId('open-repository')).toBeInTheDocument();
    expect(screen.getByTestId('open-author-blog')).toBeInTheDocument();
    expect(screen.queryByTestId('llm-endpoint')).not.toBeInTheDocument();
  });

  it('设置页可以调整大文件阈值并保存到本机', async () => {
    const user = userEvent.setup();
    renderWithAntd(<SettingsPage />);

    expect(useSettings.getState().largeFileThresholdMb).toBe(500);

    const input = screen.getByTestId(
      'settings-large-file-threshold',
    ) as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '1024');
    await user.tab();

    await waitFor(() => {
      expect(useSettings.getState().largeFileThresholdMb).toBe(1024);
    });
    expect(
      JSON.parse(window.localStorage.getItem('purgepop-settings-v1') ?? '{}')
        .largeFileThresholdMb,
    ).toBe(1024);

    await user.click(screen.getByTestId('settings-large-file-threshold-reset'));
    expect(useSettings.getState().largeFileThresholdMb).toBe(500);
  });

  it('设置页展示可更新版本与更新说明', () => {
    const info: UpdateInfo = {
      hasUpdate: true,
      currentVersion: '0.13.0',
      latestVersion: '0.14.0',
      name: 'C-Drive PurgePop v0.14.0',
      notes: '自动更新与自定义大文件阈值',
      publishedAt: '2026-12-28T00:00:00Z',
      htmlUrl: 'https://example.invalid/releases/v0.14.0',
      assetName: 'C-Drive.PurgePop_0.14.0_x64-setup.exe',
      assetUrl: 'https://example.invalid/download/setup.exe',
      assetSize: 2048,
      assetDigest: `sha256:${'a'.repeat(64)}`,
      downloadAvailable: true,
    };
    useUpdate.setState({
      info,
      download: {
        status: 'idle',
        downloadedBytes: 0,
        totalBytes: 0,
        version: null,
        installerPath: null,
        message: null,
      },
    });

    renderWithAntd(<SettingsPage />);

    expect(screen.getByTestId('settings-update-available')).toHaveTextContent(
      'v0.14.0',
    );
    expect(screen.getByTestId('settings-update-available')).toHaveTextContent(
      '自动更新与自定义大文件阈值',
    );
    expect(screen.getByTestId('settings-check-update')).toBeDisabled();
  });
});

describe('扫描与清理建议', () => {
  it('扫描过程中显示逐项进度，完成后显示清理建议', async () => {
    const running = useCleanup.getState().scanAll();
    await waitFor(() => {
      expect(useCleanup.getState().scanning).toBe(true);
    });
    renderWithAntd(<CleanupPage />);

    expect(screen.getByTestId('scan-progress-panel')).toBeInTheDocument();
    expect(screen.getByTestId('scan-checklist')).toBeInTheDocument();
    expect(screen.getByTestId('scan-source')).toHaveTextContent('演示数据');
    expect(screen.queryByTestId('selection-dock')).not.toBeInTheDocument();

    await waitFor(
      () => {
        expect(screen.getByTestId('selection-dock')).toBeInTheDocument();
        expect(
          screen.queryByTestId('scan-progress-panel'),
        ).not.toBeInTheDocument();
      },
      { timeout: 5_000 },
    );
    await running;
  });

  it('开启 AI 研判后，扫描进度包含 AI 候选阶段', async () => {
    useLlm.getState().updateConfig({ apiKey: 'sk-test' });
    const running = useCleanup.getState().scanAll();
    await waitFor(() => {
      expect(useCleanup.getState().scanning).toBe(true);
    });
    renderWithAntd(<CleanupPage />);

    expect(screen.getByTestId('scan-item-ai-candidates')).toBeInTheDocument();
    expect(screen.getByTestId('scan-item-ai-candidates')).toHaveTextContent(
      'AI 候选',
    );
    await running;
  });

  it('前端状态重置后可以重新接入仍在运行的 Rust 任务', async () => {
    const running = useCleanup.getState().scanAll();
    await waitFor(() => {
      expect(useCleanup.getState().scanning).toBe(true);
      expect(useCleanup.getState().scanChecklist.length).toBeGreaterThan(0);
    });

    resetCleanupStore();
    await useCleanup.getState().bootstrap();
    await running;

    expect(useCleanup.getState().scanStatus).toBe('completed');
    expect(useCleanup.getState().report).not.toBeNull();
    expect(useCleanup.getState().scanChecklist.every((item) => item.status === 'done')).toBe(
      true,
    );
  });
});
