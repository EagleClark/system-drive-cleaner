import type { Metadata } from 'next';
import './globals.css';
import AppProviders from './providers';

export const metadata: Metadata = {
  title: {
    default: 'DriveTidy · C 盘清理助手',
    template: '%s · DriveTidy',
  },
  description: 'Windows C 盘分级清理与 LLM 辅助研判工具',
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
