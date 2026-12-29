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
  it('完整扫描会逐项更新清单并给出清理建议、大文件与 AI 候选', async () => {
    const initial = demoStartScan('full');
    expect(initial.status).toBe('running');
    expect(initial.items).toHaveLength(CLEANUP_RULES.length + 2);

    await vi.waitFor(
      () => {
        expect(demoGetScanState().status).toBe('completed');
      },
      { timeout: 4_000 },
    );

    const completed = demoGetScanState();
    expect(completed.report).not.toBeNull();
    expect(completed.report?.largeFiles.length).toBeGreaterThan(0);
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

  it('未开启 AI 研判时仍扫描清理建议与大文件', async () => {
    const initial = demoStartScan('rules');
    expect(initial.items).toHaveLength(CLEANUP_RULES.length + 1);
    expect(initial.items.some((item) => item.key === 'large-files')).toBe(true);
    expect(initial.items.some((item) => item.key === 'ai-candidates')).toBe(false);

    await vi.waitFor(
      () => {
        expect(demoGetScanState().status).toBe('completed');
      },
      { timeout: 4_000 },
    );
    expect(demoGetScanState().report).not.toBeNull();
    expect(demoGetScanState().report?.largeFiles.length).toBeGreaterThan(0);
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

  it('按传入的大文件阈值过滤演示大文件', async () => {
    const GB = 1024 * 1024 * 1024;
    const initial = demoStartScan('rules', 3 * GB);
    expect(initial.items.find((item) => item.key === 'large-files')?.title).toContain(
      '3072 MB',
    );

    await vi.waitFor(
      () => {
        expect(demoGetScanState().status).toBe('completed');
      },
      { timeout: 4_000 },
    );

    const largeFiles = demoGetScanState().report?.largeFiles ?? [];
    expect(largeFiles).toHaveLength(1);
    expect(largeFiles[0].sizeBytes).toBeGreaterThanOrEqual(3 * GB);
  });
});
