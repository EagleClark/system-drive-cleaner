import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TreeReviewModal } from '@/app/ai-review/components/TreeReviewModal';
import { apiLlmAnalyze, apiTreeChildren } from '@/app/lib/api/cleaner';
import { demoCandidates, demoTreeChildren } from '@/app/lib/demo/demoData';
import { useLlm } from '@/app/lib/store/llm';
import { useCleanup } from '@/app/lib/store/cleanup';
import type { LlmAnalyzeResult } from '@/app/lib/types';
import { prepareDemoState, renderWithAntd } from '../helpers/render';

vi.mock('@/app/lib/api/cleaner', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/app/lib/api/cleaner')>();
  return { ...actual, apiLlmAnalyze: vi.fn(), apiTreeChildren: vi.fn() };
});

const mockedAnalyze = vi.mocked(apiLlmAnalyze);
const mockedTreeChildren = vi.mocked(apiTreeChildren);

beforeEach(async () => {
  mockedAnalyze.mockReset();
  mockedTreeChildren.mockReset();
  mockedTreeChildren.mockImplementation(async (parentId) => demoTreeChildren(parentId));
  await prepareDemoState();
  useLlm.getState().updateConfig({ apiKey: 'sk-loading-test' });
});

describe('目录树 AI 研判加载状态', () => {
  it('显示当前节点、发送数量和等待状态，完成后清除', async () => {
    const user = userEvent.setup();
    let resolveAnalyze: (result: LlmAnalyzeResult) => void = () => {};
    const pending = new Promise<LlmAnalyzeResult>((resolve) => {
      resolveAnalyze = resolve;
    });
    mockedAnalyze.mockReturnValueOnce(pending);

    const root = demoCandidates().find(
      (candidate) => candidate.id === 'demo-cand-8',
    );
    expect(root).toBeDefined();
    renderWithAntd(
      <TreeReviewModal root={root!} onClose={() => undefined} />,
    );

    await screen.findByTestId('tree-node-demo-tree-hf');
    await user.click(screen.getByTestId('tree-analyze-demo-cand-8'));

    const loading = await screen.findByTestId('tree-ai-loading');
    expect(loading).toHaveTextContent(
      'AI 正在研判「Local / .cache」的直接子项',
    );
    expect(loading).toHaveTextContent('正在研判第 1–5 项（共 5 项）');

    await act(async () => {
      resolveAnalyze({
        verdicts: [
          {
            id: 'demo-tree-hf',
            verdict: 'delete',
            confidence: 0.9,
            reason: '旧模型缓存',
            risk: 'medium',
          },
        ],
        warnings: [],
        skipped: 0,
      });
      await pending;
    });

    await waitFor(() => {
      expect(screen.queryByTestId('tree-ai-loading')).not.toBeInTheDocument();
      expect(screen.getByTestId('tree-node-demo-tree-hf')).toHaveTextContent(
        '建议清理',
      );
    });
  });

  it('超过 24 项时会自动分批研判全部直接子项', async () => {
    const user = userEvent.setup();
    const items = Array.from({ length: 30 }, (_, index) => ({
      id: `batch-${index}`,
      name: `batch-${index}`,
      path: `C:\\Users\\Example\\AppData\\Local\\batch-${index}`,
      kind: 'file' as const,
      source: '目录树',
      sizeBytes: 1024,
      fileCount: 1,
      modifiedAt: 0,
      ageDays: 30,
      extension: null,
    }));
    mockedTreeChildren.mockResolvedValueOnce({ items, truncated: false });
    mockedAnalyze.mockImplementation(async (_config, ids) => ({
      verdicts: ids.map((id) => ({
        id,
        verdict: 'review' as const,
        confidence: 0.5,
        reason: '测试',
        risk: 'medium' as const,
      })),
      warnings: [],
      skipped: 0,
    }));

    const root = demoCandidates().find(
      (candidate) => candidate.id === 'demo-cand-8',
    );
    renderWithAntd(
      <TreeReviewModal root={root!} onClose={() => undefined} />,
    );

    await screen.findByTestId('tree-node-batch-0');
    await user.click(screen.getByTestId('tree-analyze-demo-cand-8'));

    await waitFor(() => {
      expect(mockedAnalyze).toHaveBeenCalledTimes(2);
    });
    expect(mockedAnalyze.mock.calls[0][1]).toHaveLength(24);
    expect(mockedAnalyze.mock.calls[1][1]).toHaveLength(6);
  });

  it('父节点勾选时子节点联动勾选', async () => {
    const user = userEvent.setup();
    const root = demoCandidates().find(
      (candidate) => candidate.id === 'demo-cand-8',
    );
    renderWithAntd(
      <TreeReviewModal root={root!} onClose={() => undefined} />,
    );

    await screen.findByTestId('tree-node-demo-tree-hf');
    await user.click(screen.getByTestId('tree-select-demo-cand-8'));

    expect(screen.getByTestId('tree-select-demo-cand-8')).toBeChecked();
    for (const id of [
      'demo-tree-hf',
      'demo-tree-pip',
      'demo-tree-torch',
      'demo-tree-index',
      'demo-tree-lock',
    ]) {
      expect(screen.getByTestId(`tree-select-${id}`)).toBeChecked();
    }

    await user.click(screen.getByTestId('tree-select-demo-cand-8'));
    expect(screen.getByTestId('tree-select-demo-tree-hf')).not.toBeChecked();
  });

  it('关闭目录树后重新打开仍保留已完成的研判结论', async () => {
    const user = userEvent.setup();
    mockedAnalyze.mockResolvedValue({
      verdicts: [
        {
          id: 'demo-tree-hf',
          verdict: 'delete',
          confidence: 0.9,
          reason: '旧模型缓存',
          risk: 'medium',
        },
      ],
      warnings: [],
      skipped: 0,
    });
    const root = demoCandidates().find(
      (candidate) => candidate.id === 'demo-cand-8',
    );
    const first = renderWithAntd(
      <TreeReviewModal root={root!} onClose={() => undefined} />,
    );

    await screen.findByTestId('tree-node-demo-tree-hf');
    await user.click(screen.getByTestId('tree-analyze-demo-cand-8'));
    await waitFor(() => {
      expect(screen.getByTestId('tree-node-demo-tree-hf')).toHaveTextContent(
        '建议清理',
      );
    });

    first.unmount();
    renderWithAntd(<TreeReviewModal root={root!} onClose={() => undefined} />);
    await screen.findByTestId('tree-node-demo-tree-hf');
    expect(screen.getByTestId('tree-node-demo-tree-hf')).toHaveTextContent(
      '建议清理',
    );
  });

  it('目录树研判期间可以停止', async () => {
    const user = userEvent.setup();
    let resolveAnalyze: (result: LlmAnalyzeResult) => void = () => {};
    const pending = new Promise<LlmAnalyzeResult>((resolve) => {
      resolveAnalyze = resolve;
    });
    mockedAnalyze.mockReturnValueOnce(pending);
    const root = demoCandidates().find(
      (candidate) => candidate.id === 'demo-cand-8',
    );
    renderWithAntd(
      <TreeReviewModal root={root!} onClose={() => undefined} />,
    );

    await screen.findByTestId('tree-node-demo-tree-hf');
    await user.click(screen.getByTestId('tree-analyze-demo-cand-8'));
    await screen.findByTestId('tree-ai-stop');
    await user.click(screen.getByTestId('tree-ai-stop'));

    await waitFor(() => {
      expect(screen.queryByTestId('tree-ai-loading')).not.toBeInTheDocument();
    });
    expect(useCleanup.getState().analyzing).toBe(false);

    await act(async () => {
      resolveAnalyze({ verdicts: [], warnings: [], skipped: 0 });
      await pending;
    });
  });
});
