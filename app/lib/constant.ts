export interface NavItem {
  href: string;
  label: string;
}

export const NAV_ITEMS: NavItem[] = [
  { href: '/', label: '空间概览' },
  { href: '/cleanup', label: '清理建议' },
  { href: '/history', label: '清理记录' },
  { href: '/settings', label: '设置' },
];
