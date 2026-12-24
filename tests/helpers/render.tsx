import type { ReactElement } from 'react';
import { App as AntdApp, ConfigProvider } from 'antd';
import { render } from '@testing-library/react';
import { resetDemoState } from '@/app/lib/demo/demoData';
import { resetDemoScanState } from '@/app/lib/demo/demoScan';
import { resetCleanupStore, useCleanup } from '@/app/lib/store/cleanup';
import { resetLlmStore, useLlm } from '@/app/lib/store/llm';

export function renderWithAntd(ui: ReactElement) {
  return render(
    <ConfigProvider>
      <AntdApp>{ui}</AntdApp>
    </ConfigProvider>,
  );
}

export async function prepareDemoState() {
  resetDemoScanState();
  resetCleanupStore();
  resetLlmStore();
  useLlm.getState().initLlm();
  resetDemoState();
  await useCleanup.getState().bootstrap();
}
