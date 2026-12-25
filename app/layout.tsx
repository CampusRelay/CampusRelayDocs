import type { Metadata } from 'next';
import { RootProvider } from 'fumadocs-ui/provider/next';
import './global.css';
import { appName } from '@/lib/shared';

export const metadata: Metadata = {
  icons: { icon: '/favicon.svg' },
  title: { default: appName, template: `%s | ${appName}` },
  description: 'CampusRelay 校讯桥使用教程与部署文档',
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="flex flex-col min-h-screen">
        <RootProvider>{children}</RootProvider>
      </body>
    </html>
  );
}
