'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

import { ORGANIZATIONS_PATH, orgPath } from '@/constants/org';
import { useSession } from '@/contexts/auth-context';
import { useOrgId } from '@/contexts/org-context';
import { MANAGE_ROLES, WRITE_ROLES } from '@/lib/auth/session';
import type { UserRole } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/client';

// roles を指定した項目は、そのロールを持つメンバーにのみ表示する（未指定なら全員）
const NAV_ITEMS: { path: string; label: string; roles?: UserRole[] }[] = [
  { path: '/matches', label: '対戦決定', roles: WRITE_ROLES },
  { path: '/history', label: '対戦履歴' },
  { path: '/statistics', label: '統計' },
  { path: '/players', label: '選手管理' },
  { path: '/settings', label: '設定' },
  { path: '/members', label: 'メンバー', roles: MANAGE_ROLES },
];

/** アプリ共通ヘッダー（かるた会スコープのナビゲーション付き） */
export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const session = useSession();
  const orgId = useOrgId();

  const visibleNavItems = NAV_ITEMS.filter(
    (item) => !item.roles || item.roles.includes(session.role),
  );

  async function handleLogout() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  return (
    <header className="border-b bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
        <Link href={orgPath(orgId, '/matches')} className="text-lg font-bold text-gray-900">
          KarutaMatcher
        </Link>
        <nav className="flex items-center gap-4">
          {visibleNavItems.map((item) => {
            const href = orgPath(orgId, item.path);
            return (
              <Link
                key={item.path}
                href={href}
                className={`text-sm font-medium transition-colors hover:text-blue-600 ${
                  pathname.startsWith(href) ? 'text-blue-600' : 'text-gray-600'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="flex items-center gap-3">
          <Link
            href={ORGANIZATIONS_PATH}
            className="text-xs text-gray-500 hover:text-gray-700"
          >
            かるた会を切り替える
          </Link>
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
