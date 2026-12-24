import type { AiVerdictValue, HistoryEntry } from './types';

export const HISTORY_SOURCE_LABELS: Record<HistoryEntry['source'], string> = {
  rules: '清理建议',
  ai: 'AI 研判',
  mixed: '合并清理',
};

export const HISTORY_MODE_LABELS: Record<HistoryEntry['mode'], string> = {
  permanent: '永久删除',
  recycle: '移入回收站',
  empty_recycle_bin: '清空回收站',
  mixed: '混合方式',
  none: '无变化',
};

export const AI_VERDICT_META: Record<
  AiVerdictValue,
  { label: string; shortLabel: string; description: string }
> = {
  delete: {
    label: '建议清理',
    shortLabel: '可清理',
    description: '模型判断该项目的删除风险较低，但仍需你确认。',
  },
  keep: {
    label: '建议保留',
    shortLabel: '保留',
    description: '模型判断该项目可能包含个人文件、配置或仍在使用的内容。',
  },
  review: {
    label: '需要确认',
    shortLabel: '待确认',
    description: '模型无法确定，请打开所在位置自行判断。',
  },
};

export const AI_RISK_LABELS: Record<'low' | 'medium' | 'high', string> = {
  low: '删除后果轻微',
  medium: '删除后可能需要重新获取',
  high: '删除后果较大',
};
