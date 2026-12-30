'use client';

import React from 'react';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import {
  DashboardOutlined,
  DesktopOutlined,
  DeleteOutlined,
  HistoryOutlined,
  InfoCircleOutlined,
  MoonOutlined,
  SettingOutlined,
  SunOutlined,
} from '@ant-design/icons';
import { NAV_ITEMS } from '../lib/constant';
import { useCleanup } from '../lib/store/cleanup';
import { useTheme, type ThemePreference } from '../lib/store/theme';
import { AppLink } from '../components/AppLink';

const NAV_ICONS: Record<string, React.ReactNode> = {
  '/': <DashboardOutlined />,
  '/cleanup': <DeleteOutlined />,
  '/history': <HistoryOutlined />,
  '/settings': <SettingOutlined />,
  '/about': <InfoCircleOutlined />,
};

const THEME_CYCLE: ThemePreference[] = ['dark', 'light', 'system'];

const THEME_LABELS: Record<ThemePreference, string> = {
  system: '跟随系统',
  light: '浅色主题',
  dark: '深色主题',
};

const THEME_ICONS: Record<ThemePreference, React.ReactNode> = {
  system: <DesktopOutlined />,
  light: <SunOutlined />,
  dark: <MoonOutlined />,
};

export default function Aside() {
  const pathname = usePathname();
  const { setPreference, preference } = useTheme();
  const version = useCleanup((state) => state.appInfo?.version ?? '0.15.1');
  const nextPreference =
    THEME_CYCLE[(THEME_CYCLE.indexOf(preference) + 1) % THEME_CYCLE.length];

  return (
    <div className="app-sidebar">
      <div className="app-sidebar-brand">
        <div className="app-sidebar-brand-icon">
          <Image
            src="/app-icon.png"
            alt="C: 删删乐"
            width={42}
            height={42}
            priority
          />
        </div>
        <div className="app-sidebar-brand-text">
          <div className="app-sidebar-brand-title">C: 删删乐</div>
          <div className="app-sidebar-brand-subtitle">C: PurgePop</div>
        </div>
      </div>

      <nav className="app-sidebar-nav" aria-label="主导航">
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href;

          return (
            <AppLink
              key={item.href}
              href={item.href}
              title={item.label}
              data-testid={`nav-${item.href}`}
              aria-current={active ? 'page' : undefined}
              className={`app-sidebar-item${active ? ' is-active' : ''}`}
            >
              <span className="app-sidebar-icon">{NAV_ICONS[item.href]}</span>
              <span className="app-sidebar-label">{item.label}</span>
            </AppLink>
          );
        })}
      </nav>

      <div className="app-sidebar-footer">
        <AppLink
          href="/about"
          className="app-sidebar-footer-item"
          title="关于与隐私"
          data-testid="about-button"
        >
          <InfoCircleOutlined />
          <span className="app-sidebar-label">关于与隐私</span>
        </AppLink>
        <button
          type="button"
          className="app-sidebar-footer-item"
          title={`外观主题：${THEME_LABELS[preference]}（点击切换为${THEME_LABELS[nextPreference]}）`}
          aria-label={`外观主题：${THEME_LABELS[preference]}，点击切换为${THEME_LABELS[nextPreference]}`}
          data-testid="theme-toggle"
          onClick={() => setPreference(nextPreference)}
        >
          {THEME_ICONS[preference]}
          <span className="app-sidebar-label">{THEME_LABELS[preference]}</span>
        </button>
        <div className="app-sidebar-version">v{version}</div>
      </div>
    </div>
  );
}
