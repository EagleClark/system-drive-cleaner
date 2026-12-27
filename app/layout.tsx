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

// 在首帧绘制前应用主题，避免浅色用户先看到一帧深色。
const themeInitScript = `(function(){try{var p=localStorage.getItem('purgepop-theme-preference')||localStorage.getItem('drivetidy-theme')||'dark';var d=p==='light'?'light':p==='dark'?'dark':(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');var c=document.documentElement.classList;c.remove('app-theme-dark','app-theme-light');c.add('app-theme-'+d);}catch(e){document.documentElement.classList.add('app-theme-dark');}})();`;

export default function RootLayout(props: {
  children: React.ReactNode;
  aside: React.ReactNode;
  header: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <AppProviders aside={props.aside} header={props.header}>
          {props.children}
        </AppProviders>
      </body>
    </html>
  );
}
