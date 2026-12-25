import type { Metadata } from 'next';
import './globals.css';
import AppProviders from './providers';

export const metadata: Metadata = {
  title: {
    default: 'C: 删删乐 · C 盘清理助手',
    template: '%s · C: 删删乐',
  },
  description: 'Windows C 盘分级清理与 LLM 辅助研判工具',
  icons: {
    icon: '/app-icon.png',
  },
};

export default function RootLayout(props: {
  children: React.ReactNode;
  aside: React.ReactNode;
  header: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>
        <AppProviders aside={props.aside} header={props.header}>
          {props.children}
        </AppProviders>
      </body>
    </html>
  );
}
