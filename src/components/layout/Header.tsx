'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

import { CloseIcon } from '@/components/icons/CloseIcon';
import { MenuIcon } from '@/components/icons/MenuIcon';
import { HELP_PATH } from '@/constants/help';
import { ORGANIZATIONS_PATH, orgPath } from '@/constants/org';
import { useSession } from '@/contexts/auth-context';
import { useOrgId } from '@/contexts/org-context';
import { MANAGE_ROLES, WRITE_ROLES } from '@/lib/auth/roles';
import type { UserRole } from '@/lib/auth/roles';
import { createClient } from '@/lib/supabase/client';

// roles を指定した項目は、そのロールを持つメンバーにのみ表示する（未指定なら全員）
const NAV_ITEMS: { path: string; label: string; roles?: UserRole[] }[] = [
  { path: '/matches', label: '対戦決定', roles: WRITE_ROLES },
  { path: '/history', label: '対戦履歴' },
  { path: '/statistics', label: '統計' },
  { path: '/players', label: '選手管理' },
  { path: '/settings', label: '設定' },
  { path: '/change-history', label: '変更履歴' },
  { path: '/members', label: 'メンバー', roles: MANAGE_ROLES },
];

const MOBILE_MENU_ID = 'header-mobile-menu';

/**
 * アプリ共通ヘッダー（かるた会スコープのナビゲーション付き）。
 * lg 未満ではナビ・かるた会切り替え・ログアウトをメニューボタンで開閉するパネルにまとめる。
 * lg を境にするのは、max-w-4xl のコンテナ内でナビと右側ブロックを 1 行に収められる最小幅のため。
 */
export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const session = useSession();
  const orgId = useOrgId();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [prevPathname, setPrevPathname] = useState(pathname);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // ブラウザの戻る・進む等、メニュー項目のクリック以外による遷移でもパネルを閉じる
  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    setIsMenuOpen(false);
  }

  useEffect(() => {
    if (!isMenuOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setIsMenuOpen(false);
        // パネル内にあったフォーカスが失われないよう、開閉ボタンへ戻す
        menuButtonRef.current?.focus();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isMenuOpen]);

  const visibleNavItems = NAV_ITEMS.filter(
    (item) => !item.roles || item.roles.includes(session.role),
  );

  function closeMenu() {
    setIsMenuOpen(false);
  }

  async function handleLogout() {
    setIsMenuOpen(false);
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  function navLinkClass(href: string) {
    return `whitespace-nowrap text-sm font-medium transition-colors hover:text-blue-600 ${
      pathname.startsWith(href) ? 'text-blue-600' : 'text-gray-600'
    }`;
  }

  return (
    <header className="border-b bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-3">
        <Link
          href={orgPath(orgId, '/matches')}
          onClick={closeMenu}
          className="shrink-0 text-lg font-bold text-gray-900"
        >
          KarutaMatcher
        </Link>
        <nav aria-label="メインナビゲーション" className="hidden items-center gap-3 lg:flex">
          {visibleNavItems.map((item) => {
            const href = orgPath(orgId, item.path);
            return (
              <Link
                key={item.path}
                href={href}
                aria-current={pathname.startsWith(href) ? 'page' : undefined}
                className={navLinkClass(href)}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="hidden min-w-0 items-center gap-3 lg:flex">
          <Link
            href={HELP_PATH}
            className="whitespace-nowrap text-xs text-gray-500 hover:text-gray-700"
          >
            ヘルプ
          </Link>
          <Link
            href={ORGANIZATIONS_PATH}
            className="whitespace-nowrap text-xs text-gray-500 hover:text-gray-700"
          >
            かるた会を切り替える
          </Link>
          {/* 長いアドレスでナビが折り返さないよう幅を制限し、全文は title で確認できるようにする */}
          <span className="max-w-32 truncate text-xs text-gray-500" title={session.email}>
            {session.email}
          </span>
          <button
            onClick={handleLogout}
            className="whitespace-nowrap text-xs text-gray-500 hover:text-gray-700"
          >
            ログアウト
          </button>
        </div>
        <button
          ref={menuButtonRef}
          type="button"
          onClick={() => setIsMenuOpen((open) => !open)}
          aria-expanded={isMenuOpen}
          aria-controls={MOBILE_MENU_ID}
          aria-label={isMenuOpen ? 'メニューを閉じる' : 'メニューを開く'}
          className="rounded p-2 text-gray-600 hover:bg-gray-100 hover:text-gray-900 lg:hidden"
        >
          {isMenuOpen ? <CloseIcon className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}
        </button>
      </div>
      <div id={MOBILE_MENU_ID} hidden={!isMenuOpen} className="border-t px-4 py-2 lg:hidden">
        <nav aria-label="メインナビゲーション（モバイル）" className="flex flex-col">
          {visibleNavItems.map((item) => {
            const href = orgPath(orgId, item.path);
            return (
              <Link
                key={item.path}
                href={href}
                onClick={closeMenu}
                aria-current={pathname.startsWith(href) ? 'page' : undefined}
                className={`py-2 ${navLinkClass(href)}`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-2 flex flex-col border-t pt-2">
          <Link
            href={HELP_PATH}
            onClick={closeMenu}
            className="py-2 text-sm text-gray-500 hover:text-gray-700"
          >
            ヘルプ
          </Link>
          <Link
            href={ORGANIZATIONS_PATH}
            onClick={closeMenu}
            className="py-2 text-sm text-gray-500 hover:text-gray-700"
          >
            かるた会を切り替える
          </Link>
          <button
            onClick={handleLogout}
            className="py-2 text-left text-sm text-gray-500 hover:text-gray-700"
          >
            ログアウト
          </button>
        </div>
      </div>
    </header>
  );
}
