import { expect, test, type Page } from '@playwright/test';

async function waitForScan(page: Page) {
  await expect(page.locator('.app-root')).toHaveAttribute('data-ready', 'true', {
    timeout: 20_000,
  });
  await expect(page.locator('.app-root')).toHaveAttribute('data-scanning', 'false', {
    timeout: 20_000,
  });
  await expect(page.getByTestId('scan-button')).toBeEnabled({ timeout: 20_000 });
}

async function openDashboardAfterFirstScan(page: Page) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/cleanup$/);
  await waitForScan(page);
  await page.goto('/');
  await waitForScan(page);
}

test.describe('导航、主题与布局', () => {
  test('概览可以扫描、切换主题并导航到各页面', async ({ page }) => {
    await openDashboardAfterFirstScan(page);

    await expect(
      page.getByRole('heading', { name: '空间概览', level: 1 }),
    ).toBeVisible();
    await expect(page.getByTestId('safe-cleanable-bytes')).toHaveText('10.5 GB');
    await expect(page.getByTestId('demo-banner')).toBeVisible();

    const themeButton = page.getByTestId('theme-toggle');
    await expect(themeButton).toBeVisible();
    await expect(themeButton).toHaveAttribute('aria-label', /深色主题/);

    // 深色 → 浅色
    await themeButton.click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('app-theme-light')),
      )
      .toBe(true);
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('drivetidy-theme')))
      .toBe('light');
    const sidebarTitleColor = await page
      .locator('.app-sidebar-brand-title')
      .evaluate((element) => window.getComputedStyle(element).color);
    expect(sidebarTitleColor).toBe('rgb(20, 36, 29)');

    // 浅色 → 跟随系统
    await themeButton.click();
    await expect
      .poll(() =>
        page.evaluate(() => window.localStorage.getItem('purgepop-theme-preference')),
      )
      .toBe('system');
    await expect(themeButton).toHaveAttribute('aria-label', /跟随系统/);

    // 跟随系统时随系统深浅色实时切换
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('app-theme-dark')),
      )
      .toBe(true);

    // 跟随系统 → 深色 → 浅色
    await themeButton.click();
    await expect
      .poll(() =>
        page.evaluate(() => window.localStorage.getItem('purgepop-theme-preference')),
      )
      .toBe('dark');
    await themeButton.click();
    await expect
      .poll(() =>
        page.evaluate(() => window.localStorage.getItem('purgepop-theme-preference')),
      )
      .toBe('light');

    await page.reload();
    await waitForScan(page);
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('app-theme-light')),
      )
      .toBe(true);

    await page.getByTestId('nav-/cleanup').click();
    await expect(page).toHaveURL(/\/cleanup$/);
    await expect(
      page.getByRole('heading', { name: /清理建议/, level: 1 }),
    ).toBeVisible();

    await page.getByTestId('nav-/history').click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(page.getByTestId('history-list')).toBeVisible();

    await page.getByTestId('nav-/settings').click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId('llm-endpoint')).toHaveValue('https://api.deepseek.com/v1');

    await page.getByTestId('about-button').click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(
      page.getByRole('heading', { name: '关于与隐私', level: 1 }),
    ).toBeVisible();
    await expect(page.getByTestId('open-author-blog')).toBeVisible();
    await expect(page.getByTestId('llm-endpoint')).toHaveCount(0);
  });

  test('查看清理建议按钮可跳转，页面切换不会重新扫描', async ({ page }) => {
    await openDashboardAfterFirstScan(page);

    const cacheBefore = await page.evaluate(() => {
      const raw = window.localStorage.getItem('drivetidy-scan-cache-v1');
      return raw ? JSON.parse(raw).savedAt : null;
    });
    expect(cacheBefore).not.toBeNull();

    await page.getByRole('link', { name: /查看清理建议/ }).click();
    await expect(page).toHaveURL(/\/cleanup$/);
    await waitForScan(page);

    const cacheAfter = await page.evaluate(() => {
      const raw = window.localStorage.getItem('drivetidy-scan-cache-v1');
      return raw ? JSON.parse(raw).savedAt : null;
    });
    expect(cacheAfter).toBe(cacheBefore);
  });

  test('主操作按钮悬停时保持白字墨绿底', async ({ page }) => {
    await openDashboardAfterFirstScan(page);
    const button = page.locator('.scan-summary-actions .action-link-primary');

    await expect(button).toBeVisible();
    expect(await button.evaluate((element) => getComputedStyle(element).color)).toBe(
      'rgb(255, 255, 255)',
    );

    await button.hover();
    await expect
      .poll(() => button.evaluate((element) => getComputedStyle(element).color))
      .toBe('rgb(255, 255, 255)');
  });

  test('默认窗口宽度和收起侧栏时都没有横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 780 });
    await openDashboardAfterFirstScan(page);

    const wideOverflow = await page.evaluate(() => {
      const content = document.querySelector('.app-content') as HTMLElement | null;
      return {
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        content: content ? content.scrollWidth - content.clientWidth : 0,
      };
    });
    expect(wideOverflow.document).toBeLessThanOrEqual(0);
    expect(wideOverflow.content).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 960, height: 760 });
    await expect(page.locator('.ant-layout-sider-collapsed')).toBeVisible();
    await expect(page.locator('.app-sidebar-brand-title')).toBeHidden();

    const narrowOverflow = await page.evaluate(() => {
      const content = document.querySelector('.app-content') as HTMLElement | null;
      return {
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        content: content ? content.scrollWidth - content.clientWidth : 0,
      };
    });
    expect(narrowOverflow.document).toBeLessThanOrEqual(0);
    expect(narrowOverflow.content).toBeLessThanOrEqual(1);
  });

  test('收起侧栏后切换页面与刷新仍保持收起', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 780 });
    await openDashboardAfterFirstScan(page);

    const collapsedSider = page.locator('.ant-layout-sider-collapsed');
    await expect(collapsedSider).toHaveCount(0);

    await page.getByTestId('sider-toggle').click();
    await expect(collapsedSider).toBeVisible();

    await page.getByTestId('nav-/history').click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(collapsedSider).toBeVisible();

    await page.reload();
    await waitForScan(page);
    await expect(collapsedSider).toBeVisible();

    await page.getByTestId('sider-toggle').click();
    await expect(collapsedSider).toHaveCount(0);
    await page.getByTestId('nav-/cleanup').click();
    await expect(page).toHaveURL(/\/cleanup$/);
    await expect(collapsedSider).toHaveCount(0);
  });

  test('清理页里的扫描进度在默认宽度没有横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 780 });
    await page.goto('/cleanup?autostart=1');

    await expect(page.getByTestId('scan-progress-panel')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('scan-checklist')).toBeVisible();
    const overflow = await page.evaluate(() => {
      const content = document.querySelector('.app-content') as HTMLElement | null;
      return {
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        content: content ? content.scrollWidth - content.clientWidth : 0,
      };
    });
    expect(overflow.document).toBeLessThanOrEqual(0);
    expect(overflow.content).toBeLessThanOrEqual(1);
  });

  test('旧的扫描清单地址会转到清理建议页', async ({ page }) => {
    await page.goto('/scan');
    await expect(page).toHaveURL(/\/cleanup$/);
    await expect(
      page.getByRole('heading', { name: '清理建议', level: 1 }),
    ).toBeVisible();
  });

  test('旧的 AI 研判地址会转到清理建议页', async ({ page }) => {
    await page.goto('/ai-review');
    await expect(page).toHaveURL(/\/cleanup$/);
    await expect(
      page.getByRole('heading', { name: '清理建议', level: 1 }),
    ).toBeVisible();
  });
});

test.describe('清理流程', () => {
  test('默认只勾选安全项，清理前要求确认并写入记录', async ({ page }) => {
    await page.goto('/cleanup');
    await waitForScan(page);

    await expect(page.getByTestId('rule-checkbox-user-temp')).toBeChecked();
    await expect(page.getByTestId('rule-checkbox-chrome-cache')).toBeChecked();
    await expect(page.getByTestId('rule-checkbox-windows-temp')).toBeDisabled();
    await expect(page.getByTestId('rule-checkbox-npm-cache')).not.toBeChecked();
    await expect(page.getByTestId('rule-row-hibernation-file')).toContainText('仅建议');
    await expect(page.getByTestId('selection-dock')).toContainText('已选 12 项');

    await page.getByTestId('open-confirm').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByTestId('confirm-ack')).toHaveCount(0);
    await page.getByTestId('confirm-clean').click();

    await expect(page.getByTestId('clean-result')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('清理完成')).toBeVisible();
    await expect(page.getByTestId('clean-result')).toContainText('10.5 GB');

    await page.getByTestId('result-done').click();
    await expect(page.getByTestId('clean-result')).toBeHidden();

    await page.getByTestId('nav-/history').click();
    await expect(page.getByTestId('history-list')).toContainText('用户临时文件');
  });

  test('谨慎项必须勾选确认框后才能清理', async ({ page }) => {
    await page.goto('/cleanup');
    await waitForScan(page);

    await page.getByTestId('rule-checkbox-npm-cache').click();
    await page.getByTestId('open-confirm').click();
    await expect(page.getByTestId('confirm-ack')).toBeVisible();
    await expect(page.getByTestId('confirm-ack-panel')).toContainText('必填');
    await expect(page.getByTestId('confirm-ack-panel')).toContainText('清理前必须勾选确认');
    await expect(page.getByTestId('confirm-clean')).toBeDisabled();

    await page.getByTestId('confirm-ack').click();
    await expect(page.getByTestId('confirm-clean')).toBeEnabled();
  });

  test('可以按风险大类全选与取消', async ({ page }) => {
    await page.goto('/cleanup');
    await waitForScan(page);

    await page.getByTestId('select-group-caution').click();
    await expect(page.getByTestId('rule-checkbox-npm-cache')).toBeChecked();
    await page.getByTestId('clear-group-caution').click();
    await expect(page.getByTestId('rule-checkbox-npm-cache')).not.toBeChecked();
    await expect(page.getByTestId('rule-checkbox-user-temp')).toBeChecked();
  });
});

test.describe('扫描任务', () => {
  test('扫描过程中显示实时进度，任务可停止', async ({ page }) => {
    await page.goto('/cleanup?autostart=1');
    await expect(page.getByTestId('scan-progress-panel')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('scan-source')).toContainText('演示数据');
    await expect(page.getByTestId('scan-checklist')).toBeVisible();
    await expect(page.getByTestId('scan-item-user-temp')).toBeVisible();

    await page.getByTestId('scan-page-stop').click();
    await expect(page.getByTestId('scan-progress-panel')).toBeHidden({
      timeout: 20_000,
    });
    await expect(page.getByText(/上次扫描已停止/)).toBeVisible();
  });

  test('重新扫描完成后同页显示清理建议与 AI 入口', async ({ page }) => {
    await page.goto('/');
    await waitForScan(page);

    await page.getByTestId('scan-button').click();
    await expect(page).toHaveURL(/\/cleanup(?:\?autostart=1)?$/);
    await expect(page.getByTestId('scan-progress-panel')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('scan-checklist')).toBeVisible();
    await expect(page.getByTestId('scan-source')).toContainText('演示数据');
    await expect(page.getByTestId('selection-dock')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('scan-progress-panel')).toBeHidden();

    await expect(page.getByTestId('model-chip')).toBeVisible();
  });
});

test.describe('AI 研判', () => {
  test('设置页读取已保存的模型配置', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'drivetidy-llm',
        JSON.stringify({
          config: {
            protocol: 'openai',
            endpoint: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            apiKey: 'sk-stored',
            proxy: '',
          },
          modelOptions: ['deepseek-chat'],
          enabled: true,
        }),
      );
    });
    await page.goto('/settings');
    await waitForScan(page);
    await expect(page.locator('#llm-api-key')).toHaveValue('sk-stored');
    await expect(page.getByTestId('llm-test-button')).toBeEnabled();
    await expect(page.getByTestId('llm-save-settings')).toBeDisabled();
  });

  test('可以切换五种接口协议并移除常用接口预设', async ({ page }) => {
    await page.goto('/settings');
    await waitForScan(page);
    await expect(page.getByText('常用接口')).toHaveCount(0);

    await page.getByTestId('llm-protocol').click();
    await page
      .locator('.ant-select-item-option-content')
      .filter({ hasText: 'OpenAI Chat Completions' })
      .waitFor();
    await expect(
      page
        .locator('.ant-select-item-option-content')
        .filter({ hasText: 'OpenAI Responses' }),
    ).toBeVisible();
    await expect(
      page
        .locator('.ant-select-item-option-content')
        .filter({ hasText: 'Anthropic Messages' }),
    ).toBeVisible();
    await expect(
      page
        .locator('.ant-select-item-option-content')
        .filter({ hasText: 'Gemini API' }),
    ).toBeVisible();
    await expect(
      page
        .locator('.ant-select-item-option-content')
        .filter({ hasText: 'Ollama 原生' }),
    ).toBeVisible();

    await page
      .locator('.ant-select-item-option-content')
      .filter({ hasText: 'Anthropic Messages' })
      .click();
    await expect(page.locator('#llm-endpoint')).toHaveValue('https://api.anthropic.com');
    await expect(page.locator('#llm-model')).toHaveValue('claude-opus-4-8');

    await page.getByTestId('llm-protocol').click();
    await page
      .locator('.ant-select-item-option-content')
      .filter({ hasText: 'Gemini API' })
      .click();
    await expect(page.locator('#llm-endpoint')).toHaveValue(
      'https://generativelanguage.googleapis.com/v1beta',
    );
    await expect(page.locator('#llm-model')).toHaveValue('gemini-2.5-flash');

    await page.getByTestId('llm-protocol').click();
    await page
      .locator('.ant-select-item-option-content')
      .filter({ hasText: 'Ollama 原生' })
      .click();
    await expect(page.locator('#llm-endpoint')).toHaveValue('http://localhost:11434');
    await expect(page.locator('#llm-model')).toHaveValue('');

    await page.getByTestId('llm-protocol').click();
    await page
      .locator('.ant-select-item-option-content')
      .filter({ hasText: 'OpenAI Responses' })
      .click();
    await expect(page.locator('#llm-endpoint')).toHaveValue('https://api.openai.com/v1');
    await expect(page.locator('#llm-model')).toHaveValue('gpt-4.1-mini');

    await page.getByTestId('llm-protocol').click();
    await page
      .locator('.ant-select-item-option-content')
      .filter({ hasText: 'OpenAI Chat Completions' })
      .click();
    await expect(page.locator('#llm-endpoint')).toHaveValue('https://api.deepseek.com/v1');
    await expect(page.locator('#llm-model')).toHaveValue('deepseek-chat');
  });

  test('大目录可以在目录树中按层下钻并单独研判', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'drivetidy-llm',
        JSON.stringify({
          config: {
            protocol: 'openai',
            endpoint: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            apiKey: 'sk-e2e-tree',
            proxy: '',
          },
          modelOptions: ['deepseek-chat'],
          enabled: true,
        }),
      );
    });
    await page.goto('/cleanup');
    await waitForScan(page);

    const scanButton = page.getByTestId('ai-scan-candidates');
    if ((await scanButton.count()) > 0) {
      await scanButton.click();
    }
    await expect(page.getByTestId('candidate-row-demo-cand-8')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('candidate-expand-demo-cand-8')).toContainText(
      '目录树研判',
    );
    await expect(page.getByTestId('candidate-analyze-demo-cand-8')).toHaveCount(0);
    await page.getByTestId('candidate-expand-demo-cand-8').click();
    await expect(page.getByTestId('tree-review')).toBeVisible();
    await expect(page.getByTestId('tree-node-demo-tree-hf')).toBeVisible();

    await page.getByTestId('tree-depth-select').click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('tree-depth-select')).toContainText('2 层');
    await page.getByTestId('tree-load-depth').click();
    await expect(page.getByTestId('tree-node-demo-tree-hf-datasets')).toBeVisible({
      timeout: 20_000,
    });

    await page.getByTestId('tree-analyze-demo-cand-8').click();
    await expect(page.getByTestId('tree-node-demo-tree-hf')).toContainText(
      '建议清理',
      { timeout: 20_000 },
    );

    await page.getByTestId('tree-ignore-demo-tree-torch').click();
    await expect(page.getByTestId('tree-node-demo-tree-torch')).toBeHidden();
    await expect(page.getByTestId('ai-open-ignored')).toContainText(
      '不处理清单（1）',
    );

    await page.getByTestId('tree-select-demo-tree-hf').click();
    await page.getByTestId('tree-clean-selected').click();
    await expect(page.getByTestId('confirm-ack')).toBeVisible();
    await page.getByTestId('confirm-ack').click();
    await page.getByTestId('confirm-clean').click();
    await expect(page.getByTestId('clean-result')).toBeVisible({
      timeout: 20_000,
    });
    await page.getByTestId('result-done').click();
    await expect(page.getByTestId('tree-node-demo-tree-hf')).toBeHidden();

    await page.getByTestId('tree-close').click();
    await expect(page.getByTestId('tree-review')).toBeHidden();
  });

  test('填写 Key 后可以分析候选并按确认流程清理', async ({ page }) => {
    await page.goto('/settings');
    await waitForScan(page);
    await expect(page.getByTestId('llm-test-button')).toBeDisabled();
    await expect(page.getByTestId('llm-protocol')).toBeVisible();

    await page.getByTestId('llm-fetch-models').click();
    await expect(page.getByTestId('llm-model-picker')).toBeVisible();
    await expect(page.getByText('全选（4）')).toBeVisible();
    await page.getByText('deepseek-reasoner', { exact: true }).click();
    await page.getByTestId('llm-save-models').click();
    await expect(page.getByText(/已把 2 个模型加入列表/)).toBeVisible();
    await expect(page.getByTestId('llm-model-picker')).toBeHidden();
    await expect(page.getByTestId('llm-model-arrow')).toBeVisible();
    await page.locator('#llm-model').click();
    await page
      .locator('.ant-select-item-option')
      .filter({ hasText: 'deepseek-reasoner' })
      .click();
    await expect(page.locator('#llm-model')).toHaveValue('deepseek-reasoner');

    await page.getByTestId('llm-api-key').fill('sk-e2e-demo');
    await expect(page.getByTestId('llm-test-button')).toBeEnabled();
    await page.getByTestId('llm-test-button').click();
    await expect(page.getByText(/连接成功/)).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('llm-save-settings').click();

    await page.getByTestId('nav-/cleanup').click();
    await expect(page.getByTestId('ai-scan-candidates')).toBeVisible();
    await page.getByTestId('ai-scan-candidates').click();
    await expect(page.getByTestId('cleanup-ai-analyze-all')).toBeEnabled({
      timeout: 20_000,
    });

    await page.getByTestId('cleanup-ai-analyze-all').click();
    await expect(page.getByText('建议清理').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('cleanup-ai-select')).toBeVisible();
    await expect(page.getByTestId('candidate-row-demo-cand-8')).toContainText(
      '需在目录树中逐层研判',
    );

    await expect(page.getByTestId('candidate-row-demo-cand-8')).toBeVisible();
    await page.getByTestId('candidate-ignore-demo-cand-8').click();
    await expect(page.getByTestId('candidate-row-demo-cand-8')).toBeHidden();
    await page.getByTestId('ai-open-ignored').click();
    await expect(page.getByTestId('ignored-modal')).toBeVisible();
    await page.getByTestId('ignored-restore-demo-cand-8').click();
    await page.getByTestId('ignored-close').click();
    await expect(page.getByTestId('ignored-modal')).toBeHidden();
    await expect(page.getByTestId('candidate-row-demo-cand-8')).toBeVisible();

    await page.getByTestId('cleanup-ai-select').click();
    await page.getByTestId('open-confirm').click();
    await expect(page.getByTestId('confirm-ack')).toBeVisible();
    await expect(page.getByTestId('confirm-clean')).toBeDisabled();
    await page.getByTestId('confirm-ack').click();
    await page.getByTestId('confirm-clean').click();

    await expect(page.getByTestId('clean-result')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('result-done').click();
    await expect(page.getByTestId('clean-result')).toBeHidden();
  });
});
