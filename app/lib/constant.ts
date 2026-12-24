export interface NavItem {
  href: string;
  label: string;
}

export interface NavGroup {
  key: string;
  title: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'clean',
    title: '清理',
    items: [
      { href: '/', label: '空间概览' },
      { href: '/cleanup', label: '清理建议' },
      { href: '/ai-review', label: 'AI 研判' },
    ],
  },
  {
    key: 'activity',
    title: '活动',
    items: [{ href: '/history', label: '清理记录' }],
  },
  {
    key: 'system',
    title: '系统',
    items: [{ href: '/settings', label: '设置' }],
  },
];
