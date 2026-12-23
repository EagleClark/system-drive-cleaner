'use client';

import React, { useEffect } from 'react';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import { App as AntdApp, ConfigProvider, Layout } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { usePathname, useRouter } from 'next/navigation';
import { CloseOutlined, ExperimentOutlined, WarningFilled } from '@ant-design/icons';
import { apiOpenExternal } from './lib/api/cleaner';
import { isTauriRuntime } from './lib/desktop';
import { useCleanup } from './lib/store/cleanup';
import { useLlm } from './lib/store/llm';
import { useTheme } from './lib/store/theme';
import { buildThemeConfig } from './lib/theme';

const { Content, Header, Sider } = Layout;
const GITHUB_URL = 'https://github.com/EagleClark/system-drive-cleaner';

function RuntimeBanner() {
  const ready = useCleanup((state) => state.ready);
  const isDesktop = useCleanup((state) => state.isDesktop);

  if (!ready || isDesktop) {
    return null;
  }

  return (
    <div className="runtime-banner" data-testid="demo-banner">
      <ExperimentOutlined />
      <span>
        浏览器演示模式 · 当前为示例数据，不会读取或修改本机文件。完整功能请在 Windows
        桌面端运行。
      </span>
    </div>
  );
}

function ErrorBar() {
  const error = useCleanup((state) => state.error);
  const clearError = useCleanup((state) => state.clearError);

  if (!error) {
    return null;
  }

  return (
    <div className="error-bar" role="alert" data-testid="error-bar">
      <WarningFilled />
      <span>{error}</span>
      <button type="button" aria-label="关闭错误提示" onClick={clearError}>
        <CloseOutlined />
      </button>
    </div>
  );
}

export default function AppProviders(props: {
  children: React.ReactNode;
  aside: React.ReactNode;
  header: React.ReactNode;
}) {
  const { theme, algorithm, init } = useTheme();
  const initLlm = useLlm((state) => state.initLlm);
  const ready = useCleanup((state) => state.ready);
  const scanning = useCleanup((state) => state.scanning);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    init();
    initLlm();
    void useCleanup.getState().bootstrap();
  }, [init, initLlm]);

  useEffect(() => {
    document.documentElement.classList.toggle('app-theme-dark', theme === 'dark');
    document.documentElement.classList.toggle('app-theme-light', theme === 'light');
  }, [theme]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }

    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const register = async (event: string, handler: () => void) => {
      const { listen } = await import('@tauri-apps/api/event');
      const unlisten = await listen(event, handler);
      if (disposed) {
        unlisten();
      } else {
        unlisteners.push(unlisten);
      }
    };

    void (async () => {
      await register('menu-scan', () => {
        void useCleanup.getState().scanAll();
      });
      await register('menu-about', () => {
        router.push('/settings');
      });
      await register('menu-project', () => {
        void apiOpenExternal(GITHUB_URL);
      });
    })();

    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [router]);

  const themeConfig = buildThemeConfig(theme, algorithm);
  const pageKey = pathname ?? '';

  return (
    <AntdRegistry>
      <ConfigProvider locale={zhCN} theme={themeConfig}>
        <AntdApp>
          <div
            className={`app-root app-theme-${theme}`}
            data-ready={ready}
            data-scanning={scanning}
          >
            <Layout className="app-layout">
              <Sider
                className="app-sider"
                width={236}
                collapsedWidth={72}
                breakpoint="lg"
                collapsible
                trigger={null}
                theme="dark"
              >
                {props.aside}
              </Sider>
              <Layout className="main-layout">
                <Header className="app-header">{props.header}</Header>
                <RuntimeBanner />
                <ErrorBar />
                <Content className="app-content" key={pageKey}>
                  {props.children}
                </Content>
              </Layout>
            </Layout>
          </div>
        </AntdApp>
      </ConfigProvider>
    </AntdRegistry>
  );
}
