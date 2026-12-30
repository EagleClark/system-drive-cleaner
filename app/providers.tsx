'use client';

import React, { useEffect } from 'react';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import { App as AntdApp, ConfigProvider, Layout } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import {
  CloseOutlined,
  ExperimentOutlined,
  ReloadOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { apiOpenExternal } from './lib/api/cleaner';
import { isTauriRuntime } from './lib/desktop';
import { useCleanup } from './lib/store/cleanup';
import { useLlm } from './lib/store/llm';
import { useSettings } from './lib/store/settings';
import { useTheme } from './lib/store/theme';
import { useUi } from './lib/store/ui';
import { buildThemeConfig } from './lib/theme';
import { navigateTo } from './lib/navigation';
import { requestScanFlow } from './lib/scanFlow';
import { autoCheckForUpdates, useUpdate } from './lib/store/update';
import { UpdateBanner } from './components/UpdateBanner';

const { Content, Header, Sider } = Layout;
const GITHUB_URL = 'https://github.com/EagleClark/system-drive-cleaner';

function RuntimeBanner() {
  const ready = useCleanup((state) => state.ready);
  const isDesktop = useCleanup((state) => state.isDesktop);

  if (!ready || isDesktop) {
    return null;
  }

  return (
    <div className="runtime-banner" data-testid="demo-banner" role="note">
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
  const retryBootstrap = useCleanup((state) => state.retryBootstrap);
  const ready = useCleanup((state) => state.ready);
  const drive = useCleanup((state) => state.drive);

  if (!error) {
    return null;
  }

  const canRetry = !drive || !ready;

  return (
    <div className="error-bar" role="alert" data-testid="error-bar">
      <WarningFilled />
      <span>{error}</span>
      {canRetry ? (
        <button
          type="button"
          className="error-bar-retry"
          onClick={() => {
            void retryBootstrap();
          }}
        >
          <ReloadOutlined /> 重新加载
        </button>
      ) : null}
      <button
        type="button"
        className="error-bar-close"
        aria-label="关闭错误提示"
        onClick={clearError}
      >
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
  const initSettings = useSettings((state) => state.init);
  const collapsed = useUi((state) => state.collapsed);
  const setAutoCollapsed = useUi((state) => state.setAutoCollapsed);
  const initUi = useUi((state) => state.init);
  const ready = useCleanup((state) => state.ready);
  const scanning = useCleanup((state) => state.scanning);
  const settingsInitialized = useSettings((state) => state.initialized);
  const autoCheckUpdates = useSettings((state) => state.autoCheckUpdates);

  useEffect(() => {
    initUi();
    initSettings();
    init();
    initLlm();
    void useCleanup.getState().bootstrap();
  }, [init, initLlm, initSettings, initUi]);

  useEffect(() => {
    document.documentElement.classList.toggle('app-theme-dark', theme === 'dark');
    document.documentElement.classList.toggle('app-theme-light', theme === 'light');
  }, [theme]);

  useEffect(() => {
    void useUpdate.getState().hydrate();
  }, []);

  useEffect(() => {
    if (!settingsInitialized || !autoCheckUpdates) {
      return;
    }
    void autoCheckForUpdates();
  }, [settingsInitialized, autoCheckUpdates]);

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
      try {
        await register('menu-scan', () => {
          requestScanFlow();
        });
        await register('menu-about', () => {
          navigateTo('/about');
        });
        await register('menu-project', () => {
          void apiOpenExternal(GITHUB_URL);
        });
      } catch {
        // 事件注册失败时仍可正常使用页面内按钮。
      }
    })();

    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, []);

  const themeConfig = buildThemeConfig(theme, algorithm);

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
                collapsedWidth={68}
                breakpoint="lg"
                collapsed={collapsed}
                onBreakpoint={setAutoCollapsed}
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
                <UpdateBanner />
                <Content className="app-content">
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
