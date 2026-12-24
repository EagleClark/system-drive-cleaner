import { beforeEach, describe, expect, it } from 'vitest';
import { demoCandidates, demoScanReport } from '@/app/lib/demo/demoData';
import {
  clearScanCaches,
  hasAttemptedAutoScan,
  markAutoScanAttempted,
  readCandidateCache,
  readScanCache,
  writeCandidateCache,
  writeScanCache,
} from '@/app/lib/scanCache';

beforeEach(() => {
  clearScanCaches();
});

describe('本机扫描缓存', () => {
  it('按应用版本读写清理建议缓存', () => {
    const report = demoScanReport();

    writeScanCache(report, '0.1.1');

    expect(readScanCache('0.1.1')?.report.scannedAt).toBe(report.scannedAt);
    expect(readScanCache('0.1.0')).toBeNull();
  });

  it('AI 候选只对当前应用进程有效', () => {
    const candidates = demoCandidates();

    writeCandidateCache(
      candidates,
      {
        [candidates[0].id]: {
          id: candidates[0].id,
          verdict: 'review',
          confidence: 0.5,
          reason: '测试',
          risk: 'medium',
        },
      },
      '0.1.1',
      'session-a',
    );

    expect(readCandidateCache('0.1.1', 'session-a')?.candidates).toHaveLength(
      candidates.length,
    );
    expect(readCandidateCache('0.1.1', 'session-b')).toBeNull();
  });

  it('记录本次会话是否已经尝试过自动扫描', () => {
    expect(hasAttemptedAutoScan('0.1.1', 'session-a')).toBe(false);
    markAutoScanAttempted('0.1.1', 'session-a');
    expect(hasAttemptedAutoScan('0.1.1', 'session-a')).toBe(true);
    expect(hasAttemptedAutoScan('0.1.1', 'session-b')).toBe(false);
  });
});
