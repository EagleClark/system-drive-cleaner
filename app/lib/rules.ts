import ruleData from '../../shared/cleanup-rules.json';
import type { CleanupItem, RiskLevel, RuleSet } from './types';

export const RULE_SET = ruleData as unknown as RuleSet;
export const CLEANUP_RULES = RULE_SET.rules;

export interface RiskMeta {
  label: string;
  shortLabel: string;
  description: string;
  tone: RiskLevel;
}

export const RISK_ORDER: RiskLevel[] = ['safe', 'caution', 'risky'];

export const RISK_META: Record<RiskLevel, RiskMeta> = {
  safe: {
    label: '可放心清理',
    shortLabel: '安全',
    description: '临时文件、缓存与可自动重建的内容。默认勾选，清理后通常会自动重建。',
    tone: 'safe',
  },
  caution: {
    label: '建议先确认',
    shortLabel: '谨慎',
    description: '可能需要重新下载、重新登录，或失去回收站中的恢复机会。默认不勾选。',
    tone: 'caution',
  },
  risky: {
    label: '谨慎处理',
    shortLabel: '高风险',
    description: '涉及系统回滚、休眠、组件存储与还原点。仅提供建议，不会自动清理。',
    tone: 'risky',
  },
};

export function findRule(ruleId: string) {
  return CLEANUP_RULES.find((rule) => rule.id === ruleId);
}

export function groupByRisk<T extends { risk: RiskLevel }>(items: T[]) {
  return RISK_ORDER.map((risk) => ({
    risk,
    meta: RISK_META[risk],
    items: items.filter((item) => item.risk === risk),
  }));
}

export function defaultSelectedRuleIds(report: {
  items: CleanupItem[];
  isAdmin: boolean;
}): string[] {
  return report.items
    .filter((item) => {
      const rule = findRule(item.ruleId);
      return Boolean(
        rule &&
          rule.cleanable &&
          rule.risk === 'safe' &&
          rule.defaultSelected &&
          item.exists &&
          (!item.requiresAdmin || report.isAdmin),
      );
    })
    .map((item) => item.ruleId);
}

export function safeSelectableRuleIds(report: {
  items: CleanupItem[];
  isAdmin: boolean;
}): string[] {
  return report.items
    .filter(
      (item) =>
        item.cleanable &&
        item.risk === 'safe' &&
        item.exists &&
        (!item.requiresAdmin || report.isAdmin),
    )
    .map((item) => item.ruleId);
}
