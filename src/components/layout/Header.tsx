'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV_ITEMS = [
  { href: '/matches', label: '対戦決定' },
  { href: '/history', label: '対戦履歴' },
  { href: '/statistics', label: '統計' },
  { href: '/players', label: '選手管理' },
  { href: '/settings', label: '設定' },
] as const;

/** アプリ共通ヘッダー（ナビゲーション付き） */
export function Header() {
  const pathname = usePathname();

  return (
    <header className="border-b bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
        <Link href="/" className="text-lg font-bold text-gray-900">
          KarutaMatcher
        </Link>
        <nav className="flex gap-4">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`text-sm font-medium transition-colors hover:text-blue-600 ${
                pathname.startsWith(item.href) ? 'text-blue-600' : 'text-gray-600'
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
