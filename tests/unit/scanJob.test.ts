import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLEANUP_RULES } from '@/app/lib/rules';
import {
  demoCancelScan,
  demoGetScanState,
  demoStartScan,
  resetDemoScanState,
} from '@/app/lib/demo/demoScan';

beforeEach(() => {
  resetDemoScanState();
});

describe('演示模式扫描任务', () => {
  it('完整扫描会逐项更新清单并给出清理建议与 AI 候选', async () => {
    const initial = demoStartScan('full');
    expect(initial.status).toBe('running');
    expect(initial.items).toHaveLength(CLEANUP_RULES.length + 1);

    await vi.waitFor(
      () => {
        expect(demoGetScanState().status).toBe('completed');
      },
      { timeout: 4_000 },
    );

    const completed = demoGetScanState();
    expect(completed.report).not.toBeNull();
    expect(completed.candidates).not.toBeNull();
    expect(completed.items.every((item) => item.status === 'done')).toBe(true);
  });

  it('只扫描 AI 候选时不会丢掉上一次清理建议', async () => {
    demoStartScan('full');
    await vi.waitFor(
      () => {
        expect(demoGetScanState().status).toBe('completed');
      },
      { timeout: 4_000 },
    );
    const scannedAt = demoGetScanState().report?.scannedAt;

    const candidatesOnly = demoStartScan('candidates');
    expect(candidatesOnly.items).toHaveLength(1);
    await vi.waitFor(
      () => {
        expect(demoGetScanState().status).toBe('completed');
      },
      { timeout: 4_000 },
    );
    expect(demoGetScanState().report?.scannedAt).toBe(scannedAt);
  });

  it('未开启 AI 研判时只生成清理建议清单', async () => {
    const initial = demoStartScan('rules');
    expect(initial.items).toHaveLength(CLEANUP_RULES.length);
    expect(initial.items.some((item) => item.key === 'ai-candidates')).toBe(false);

    await vi.waitFor(
      () => {
        expect(demoGetScanState().status).toBe('completed');
      },
      { timeout: 4_000 },
    );
    expect(demoGetScanState().report).not.toBeNull();
  });

  it('可以中途停止扫描', async () => {
    demoStartScan('full');
    await vi.waitFor(
      () => {
        expect(
          demoGetScanState().items.some((item) => item.status === 'running'),
        ).toBe(true);
      },
      { timeout: 1_000 },
    );
    demoCancelScan();
    const cancelled = demoGetScanState();
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.items.some((item) => item.status === 'cancelled')).toBe(true);
  });
});
