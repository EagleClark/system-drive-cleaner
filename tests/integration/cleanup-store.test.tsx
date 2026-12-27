import { beforeEach, describe, expect, it } from 'vitest';
import { useCleanup } from '@/app/lib/store/cleanup';
import { useLlm } from '@/app/lib/store/llm';
import { prepareDemoState } from '../helpers/render';

describe('清理状态', () => {
  beforeEach(async () => {
    await prepareDemoState();
  });

  it('清理后被占用的候选会保留并标记失败', async () => {
    // 演示模式下启用 AI 并查找候选（候选列表才会包含 demo-cand-4）。
    useLlm.getState().updateConfig({ apiKey: 'sk-store-test' });
    await useCleanup.getState().scanOnlyCandidates();
    expect(
      useCleanup.getState().candidates.some((candidate) => candidate.id === 'demo-cand-4'),
    ).toBe(true);

    useCleanup.getState().setCandidateSelection(['demo-cand-4']);
    const result = await useCleanup.getState().cleanSelection('recycle');

    const failed = result.items.find((item) => item.id === 'demo-cand-4');
    expect(failed?.failedCount).toBe(1);
    expect(failed?.remaining).toBe(true);

    const after = useCleanup.getState();
    expect(after.candidates.some((candidate) => candidate.id === 'demo-cand-4')).toBe(true);
    expect(after.lastFailures['demo-cand-4']?.failedCount).toBe(1);
    // 保留的失败项仍处于勾选状态，便于再次重试。
    expect(after.selectedCandidateIds).toContain('demo-cand-4');
  });

  it('勾选结果写入会话存储，重新 bootstrap 后恢复', async () => {
    useCleanup.getState().setRuleSelection(['user-temp']);
    useCleanup.getState().setCandidateSelection(['demo-large-1']);

    const stored = JSON.parse(
      window.sessionStorage.getItem('purgepop-selection-v1') ?? '{}',
    );
    expect(stored.ruleIds).toEqual(['user-temp']);
    expect(stored.candidateIds).toEqual(['demo-large-1']);
    expect(typeof stored.scannedAt).toBe('number');

    const scanCache = window.localStorage.getItem('drivetidy-scan-cache-v1');
    expect(scanCache).not.toBeNull();

    // 模拟页面整页跳转后的重新引导：保留缓存与会话选择，重置内存状态。
    const { resetCleanupStore } = await import('@/app/lib/store/cleanup');
    resetCleanupStore();
    window.localStorage.setItem('drivetidy-scan-cache-v1', scanCache!);
    window.sessionStorage.setItem('purgepop-selection-v1', JSON.stringify(stored));
    await useCleanup.getState().bootstrap();

    expect(useCleanup.getState().selectedRuleIds).toEqual(['user-temp']);
    expect(useCleanup.getState().selectedCandidateIds).toEqual(['demo-large-1']);
  });

  it('排除规则后从报告与选择中移除', async () => {
    expect(useCleanup.getState().report?.items.some((item) => item.ruleId === 'user-temp')).toBe(
      true,
    );

    await useCleanup.getState().setExcludedRuleIds(['user-temp']);

    const state = useCleanup.getState();
    expect(state.excludedRuleIds).toEqual(['user-temp']);
    expect(state.report?.items.some((item) => item.ruleId === 'user-temp')).toBe(false);
    expect(state.selectedRuleIds).not.toContain('user-temp');
  });
});
