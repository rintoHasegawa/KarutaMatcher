'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

import { useSession } from '@/contexts/auth-context';
import { createClient } from '@/lib/supabase/client';

const NAV_ITEMS = [
  { href: '/matches', label: '対戦決定', writeOnly: true },
  { href: '/history', label: '対戦履歴', writeOnly: false },
  { href: '/statistics', label: '統計', writeOnly: false },
  { href: '/players', label: '選手管理', writeOnly: false },
  { href: '/settings', label: '設定', writeOnly: false },
] as const;

/** アプリ共通ヘッダー（ナビゲーション付き） */
export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const session = useSession();

  const showMembers = session.role === 'admin' || session.role === 'master';

  async function handleLogout() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  return (
    <header className="border-b bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
        <Link href="/" className="text-lg font-bold text-gray-900">
          KarutaMatcher
        </Link>
        <nav className="flex items-center gap-4">
          {NAV_ITEMS.filter((item) => !item.writeOnly || session.role !== 'viewer').map((item) => (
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
          {showMembers && (
            <Link
              href="/members"
              className={`text-sm font-medium transition-colors hover:text-blue-600 ${
                pathname.startsWith('/members') ? 'text-blue-600' : 'text-gray-600'
              }`}
            >
              メンバー
            </Link>
          )}
        </nav>
        <div className="flex items-center gap-3">
          <span className="text-xs text-gray-500">{session.email}</span>
          <button
            onClick={handleLogout}
            className="text-xs text-gray-500 hover:text-gray-700"
          >
            ログアウト
          </button>
        </div>
      </div>
    </header>
  );
}
