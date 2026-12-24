import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TreeReviewModal } from '@/app/ai-review/components/TreeReviewModal';
import { apiLlmAnalyze } from '@/app/lib/api/cleaner';
import { demoCandidates } from '@/app/lib/demo/demoData';
import { useLlm } from '@/app/lib/store/llm';
import type { AiVerdict } from '@/app/lib/types';
import { prepareDemoState, renderWithAntd } from '../helpers/render';

vi.mock('@/app/lib/api/cleaner', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/app/lib/api/cleaner')>();
  return { ...actual, apiLlmAnalyze: vi.fn() };
});

const mockedAnalyze = vi.mocked(apiLlmAnalyze);

beforeEach(async () => {
  mockedAnalyze.mockReset();
  await prepareDemoState();
  useLlm.getState().updateConfig({ apiKey: 'sk-loading-test' });
});

describe('目录树 AI 研判加载状态', () => {
  it('显示当前节点、发送数量和等待状态，完成后清除', async () => {
    const user = userEvent.setup();
    let resolveAnalyze: (verdicts: AiVerdict[]) => void = () => {};
    const pending = new Promise<AiVerdict[]>((resolve) => {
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
    expect(loading).toHaveTextContent('本层共 5 项，本次最多发送前 5 项');

    await act(async () => {
      resolveAnalyze([
        {
          id: 'demo-tree-hf',
          verdict: 'delete',
          confidence: 0.9,
          reason: '旧模型缓存',
          risk: 'medium',
        },
      ]);
      await pending;
    });

    await waitFor(() => {
      expect(screen.queryByTestId('tree-ai-loading')).not.toBeInTheDocument();
      expect(screen.getByTestId('tree-node-demo-tree-hf')).toHaveTextContent(
        '建议清理',
      );
    });
  });
});
