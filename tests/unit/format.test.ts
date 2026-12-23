import { describe, expect, it } from 'vitest';
import {
  formatAge,
  formatBytes,
  formatCount,
  formatDateTime,
  formatPercent,
} from '@/app/lib/format';

describe('格式化工具', () => {
  it('按二进制单位格式化容量', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.00 KB');
    expect(formatBytes(10 * 1024 ** 2)).toBe('10.0 MB');
    expect(formatBytes(2.25 * 1024 ** 3)).toBe('2.25 GB');
    expect(formatBytes(500 * 1024 ** 3)).toBe('500 GB');
  });

  it('格式化数字、百分比与时间', () => {
    expect(formatCount(1234)).toBe('1,234');
    expect(formatPercent(91)).toBe('91.0%');
    expect(formatPercent(Number.NaN)).toBe('—');
    expect(formatDateTime(0)).toBe('—');
  });

  it('把天数转换为可读的时间跨度', () => {
    expect(formatAge(0)).toBe('刚刚');
    expect(formatAge(12)).toBe('12 天');
    expect(formatAge(65)).toBe('2 个月');
    expect(formatAge(400)).toBe('1.1 年');
  });
});
