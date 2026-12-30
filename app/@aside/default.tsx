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

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  title: string;
  icon: React.ReactNode;
}> = [
  {
    value: 'system',
    label: '系统',
    title: '跟随系统',
    icon: <DesktopOutlined />,
  },
  { value: 'light', label: '浅色', title: '浅色主题', icon: <SunOutlined /> },
  { value: 'dark', label: '深色', title: '深色主题', icon: <MoonOutlined /> },
];

export default function Aside() {
  const pathname = usePathname();
  const { setPreference, preference } = useTheme();
  const version = useCleanup((state) => state.appInfo?.version ?? '0.14.4');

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
        <div
          className="app-sidebar-theme"
          role="group"
          aria-label="外观主题"
          data-testid="theme-switcher"
        >
          {THEME_OPTIONS.map((option) => {
            const active = preference === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`app-sidebar-theme-option${
                  active ? ' is-active' : ''
                }`}
                title={option.title}
                aria-label={option.title}
                aria-pressed={active}
                onClick={() => setPreference(option.value)}
                data-testid={`theme-option-${option.value}`}
              >
                <span className="app-sidebar-theme-icon">{option.icon}</span>
                <span className="app-sidebar-label">{option.label}</span>
              </button>
            );
          })}
        </div>
        <div className="app-sidebar-version">v{version}</div>
      </div>
    </div>
  );
}
