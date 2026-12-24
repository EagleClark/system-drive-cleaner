export interface RouteMeta {
  title: string;
  subtitle: string;
}

export const ROUTER_MAP: Record<string, RouteMeta> = {
  '/': {
    title: '空间概览',
    subtitle: 'C 盘容量与本次扫描结果',
  },
  '/scan': {
    title: '扫描清单',
    subtitle: '后台扫描任务与逐项进度',
  },
  '/cleanup': {
    title: '清理建议',
    subtitle: '按风险分级，逐项确认',
  },
  '/ai-review': {
    title: 'AI 研判',
    subtitle: '拿不准的文件，交给你的模型',
  },
  '/history': {
    title: '清理记录',
    subtitle: '本机历史与释放统计',
  },
  '/settings': {
    title: '设置',
    subtitle: 'AI、扫描与系统权限',
  },
  '/about': {
    title: '关于与隐私',
    subtitle: '版本、隐私与许可证',
  },
};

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
      { href: '/scan', label: '扫描清单' },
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
