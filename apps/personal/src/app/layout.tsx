import type { Metadata, Viewport } from 'next';

import { APP_DESCRIPTION, APP_NAME, APP_SHORT_NAME, HEADER_COLOR } from '@personal/constants/app';

import './globals.css';

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
  description: APP_DESCRIPTION,
  appleWebApp: { capable: true, title: APP_SHORT_NAME, statusBarStyle: 'default' },
  // 試合の日付や枚数を電話番号のリンクに変えさせない
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // 切り欠きのある端末で画面の端まで使う（余白は env(safe-area-inset-*) で足す）．拡大の上限は付けない
  viewportFit: 'cover',
  themeColor: HEADER_COLOR,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
