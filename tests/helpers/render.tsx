import type { ReactElement } from 'react';
import { App as AntdApp, ConfigProvider } from 'antd';
import { render } from '@testing-library/react';
import { resetDemoState } from '@/app/lib/demo/demoData';
import { resetCleanupStore, useCleanup } from '@/app/lib/store/cleanup';
import { resetLlmStore } from '@/app/lib/store/llm';

export function renderWithAntd(ui: ReactElement) {
  return render(
    <ConfigProvider>
      <AntdApp>{ui}</AntdApp>
    </ConfigProvider>,
  );
}

export async function prepareDemoState() {
  resetCleanupStore();
  resetLlmStore();
  resetDemoState();
  await useCleanup.getState().bootstrap();
}
