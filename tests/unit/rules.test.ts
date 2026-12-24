import { describe, expect, it } from 'vitest';
import { demoScanReport } from '@/app/lib/demo/demoData';
import {
  CLEANUP_RULES,
  findRule,
  RISK_META,
  RISK_ORDER,
  defaultSelectedRuleIds,
  groupByRisk,
} from '@/app/lib/rules';

describe('分级清理规则', () => {
  it('内置规则至少覆盖三类风险且 id 唯一', () => {
    expect(CLEANUP_RULES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(CLEANUP_RULES.map((rule) => rule.id)).size).toBe(CLEANUP_RULES.length);
    expect(new Set(CLEANUP_RULES.map((rule) => rule.risk))).toEqual(
      new Set(['safe', 'caution', 'risky']),
    );
  });

  it('只有安全项默认勾选，高风险项不直接清理', () => {
    for (const rule of CLEANUP_RULES) {
      if (rule.defaultSelected) {
        expect(rule.risk).toBe('safe');
      }
      if (rule.risk === 'risky') {
        expect(rule.cleanable).toBe(false);
      }
    }
  });

  it('默认勾选会排除需要管理员权限的项目', () => {
    const report = demoScanReport();
    const selected = defaultSelectedRuleIds(report);

    expect(selected).toContain('user-temp');
    expect(selected).toContain('chrome-cache');
    expect(selected).not.toContain('windows-temp');
    expect(selected).not.toContain('windows-update-cache');
    expect(selected).not.toContain('hibernation-file');
  });

  it('按风险顺序分组并带有展示元数据', () => {
    const groups = groupByRisk(CLEANUP_RULES);
    expect(groups.map((group) => group.risk)).toEqual(RISK_ORDER);
    expect(groups[0].meta.label).toBe(RISK_META.safe.label);
    expect(groups.reduce((sum, group) => sum + group.items.length, 0)).toBe(
      CLEANUP_RULES.length,
    );
  });

  it('pnpm 等开发工具缓存使用更直白的名称', () => {
    const pnpm = findRule('pnpm-store');
    expect(pnpm?.title).toBe('pnpm 依赖缓存');
    expect(pnpm?.title).not.toContain('内容寻址');
    expect(findRule('npm-cache')?.title).toBe('npm 依赖缓存');
  });
});
