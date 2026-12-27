import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CleanupPage from '@/app/cleanup/page';
import {
  apiCancelLlmAnalyze,
  apiLlmAnalyze,
} from '@/app/lib/api/cleaner';
import { useCleanup } from '@/app/lib/store/cleanup';
import { useLlm } from '@/app/lib/store/llm';
import type { LlmAnalyzeResult } from '@/app/lib/types';
import { prepareDemoState, renderWithAntd } from '../helpers/render';

vi.mock('@/app/lib/api/cleaner', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/app/lib/api/cleaner')>();
  return {
    ...actual,
    apiLlmAnalyze: vi.fn(),
    apiCancelLlmAnalyze: vi.fn(),
  };
});

const mockedAnalyze = vi.mocked(apiLlmAnalyze);
const mockedCancel = vi.mocked(apiCancelLlmAnalyze);

beforeEach(async () => {
  mockedAnalyze.mockReset();
  mockedCancel.mockReset();
  mockedCancel.mockResolvedValue(undefined);
  await prepareDemoState();
  useLlm.getState().updateConfig({ apiKey: 'sk-stop-test' });
});

describe('AI 研判停止', () => {
  it('AI 研判全部期间可以停止并立即退出等待状态', async () => {
    const user = userEvent.setup();
    let resolveAnalyze: (result: LlmAnalyzeResult) => void = () => {};
    const pending = new Promise<LlmAnalyzeResult>((resolve) => {
      resolveAnalyze = resolve;
    });
    mockedAnalyze.mockReturnValueOnce(pending);

    renderWithAntd(<CleanupPage />);
    await user.click(screen.getByTestId('cleanup-ai-analyze-all'));
    await screen.findByTestId('cleanup-ai-stop');
    await user.click(screen.getByTestId('cleanup-ai-stop'));

    await waitFor(() => {
      expect(
        screen.queryByTestId('cleanup-ai-stop'),
      ).not.toBeInTheDocument();
    });
    expect(useCleanup.getState().analyzing).toBe(false);
    expect(mockedCancel).toHaveBeenCalled();

    await act(async () => {
      resolveAnalyze({ verdicts: [], warnings: [], skipped: 0 });
      await pending;
    });
  });
});
