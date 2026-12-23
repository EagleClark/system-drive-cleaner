import { beforeEach, describe, expect, it } from 'vitest';
import {
  demoCandidates,
  demoCleanCandidates,
  demoCleanRules,
  demoHistory,
  demoScanReport,
  demoVerdicts,
  resetDemoState,
} from '@/app/lib/demo/demoData';

beforeEach(() => {
  resetDemoState();
});

describe('浏览器演示数据', () => {
  it('扫描结果覆盖全部规则并带有示例警告', () => {
    const report = demoScanReport();
    expect(report.items.length).toBeGreaterThanOrEqual(20);
    expect(report.warnings.join('')).toContain('浏览器演示模式');
    expect(report.totalBytes).toBeGreaterThan(0);
  });

  it('清理安全项后为对应项目记入历史', () => {
    const result = demoCleanRules(['user-temp'], true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].mode).toBe('permanent');
    expect(result.bytes).toBeGreaterThan(0);
    expect(demoHistory()[0].titles).toContain('用户临时文件');
  });

  it('清理候选与生成 AI 建议只作用于当前列表', () => {
    const first = demoCandidates()[0];
    const verdicts = demoVerdicts([first.id]);
    expect(verdicts).toHaveLength(1);
    expect(['delete', 'keep', 'review']).toContain(verdicts[0].verdict);

    const result = demoCleanCandidates([first.id], false);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].mode).toBe('recycle');
    expect(demoCandidates().some((candidate) => candidate.id === first.id)).toBe(false);
  });
});
