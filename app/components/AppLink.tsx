'use client';

import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { navigateTo } from '../lib/navigation';

/**
 * 桌面端整页跳转链接。
 *
 * 静态导出的页面配合 Tauri 自定义协议时，Next.js 的客户端 RSC 导航在 WebView2
 * 中可能出现不可靠或长时间等待的情况。这里使用浏览器原生跳转，保证每次点击都能
 * 真正打开目标页面；扫描结果会通过本机缓存恢复，因此跳转后不需要重新扫描。
 */
export function AppLink({
  href,
  onClick,
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);

    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (rest.target && rest.target !== '_self')
    ) {
      return;
    }

    event.preventDefault();
    navigateTo(href);
  };

  return (
    <a href={href} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
