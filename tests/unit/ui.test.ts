import { beforeEach, describe, expect, it } from 'vitest';
import { useUi } from '@/app/lib/store/ui';

describe('侧栏状态', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useUi.setState({ collapsed: false, autoCollapsed: false, userCollapsed: false });
  });

  it('手动收起后写入本机，并在重新初始化时恢复', () => {
    useUi.getState().toggleSider();
    expect(useUi.getState().collapsed).toBe(true);
    expect(document.documentElement.classList.contains('app-sider-collapsed')).toBe(
      true,
    );
    expect(window.localStorage.getItem('purgepop-ui-v1')).toBe(
      '{"collapsed":true}',
    );

    useUi.setState({ collapsed: false, autoCollapsed: false, userCollapsed: false });
    useUi.getState().init();
    expect(useUi.getState().collapsed).toBe(true);
    expect(useUi.getState().userCollapsed).toBe(true);
    expect(document.documentElement.classList.contains('app-sider-collapsed')).toBe(
      true,
    );
  });

  it('宽视口断点回调不会展开用户手动收起的侧栏', () => {
    useUi.getState().toggleSider();
    useUi.getState().setAutoCollapsed(false);
    expect(useUi.getState().collapsed).toBe(true);

    useUi.getState().toggleSider();
    expect(useUi.getState().collapsed).toBe(false);
    useUi.getState().setAutoCollapsed(false);
    expect(useUi.getState().collapsed).toBe(false);
  });

  it('窄视口自动收起，回到宽视口时恢复用户上次的选择', () => {
    useUi.getState().setAutoCollapsed(true);
    expect(useUi.getState().collapsed).toBe(true);

    useUi.getState().setAutoCollapsed(false);
    expect(useUi.getState().collapsed).toBe(false);
  });
});
