'use client';

import React from 'react';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import {
  DashboardOutlined,
  DeleteOutlined,
  HistoryOutlined,
  InfoCircleOutlined,
  MoonOutlined,
  SettingOutlined,
  SunOutlined,
} from '@ant-design/icons';
import { NAV_ITEMS } from '../lib/constant';
import { useCleanup } from '../lib/store/cleanup';
import { useTheme } from '../lib/store/theme';
import { AppLink } from '../components/AppLink';

const NAV_ICONS: Record<string, React.ReactNode> = {
  '/': <DashboardOutlined />,
  '/cleanup': <DeleteOutlined />,
  '/history': <HistoryOutlined />,
  '/settings': <SettingOutlined />,
  '/about': <InfoCircleOutlined />,
};

export default function Aside() {
  const pathname = usePathname();
  const { switchTheme, theme } = useTheme();
  const version = useCleanup((state) => state.appInfo?.version ?? '0.12.0');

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
          title={theme === 'dark' ? '切换为浅色主题' : '切换为深色主题'}
          data-testid="theme-toggle"
          aria-label={theme === 'dark' ? '切换为浅色主题' : '切换为深色主题'}
          onClick={switchTheme}
        >
          {theme === 'dark' ? <SunOutlined /> : <MoonOutlined />}
          <span className="app-sidebar-label">
            {theme === 'dark' ? '浅色主题' : '深色主题'}
          </span>
        </button>
        <div className="app-sidebar-version">v{version}</div>
      </div>
    </div>
  );
}
