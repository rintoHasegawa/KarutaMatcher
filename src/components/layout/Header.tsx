'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

import { CloseIcon } from '@/components/icons/CloseIcon';
import { MenuIcon } from '@/components/icons/MenuIcon';
import { PAGE_CONTAINER_CLASS } from '@/constants/layout';
import { orgPath } from '@/constants/org';
import { useSession } from '@/contexts/auth-context';
import { useOrgId } from '@/contexts/org-context';
import { MANAGE_ROLES, WRITE_ROLES } from '@/lib/auth/roles';
import type { UserRole } from '@/lib/auth/roles';
import { createClient } from '@/lib/supabase/client';

import { AccountMenu, accountLinkItems } from './AccountMenu';
import { HEADER_FOCUS_CLASS } from './header-styles';

// roles を指定した項目は、そのロールを持つメンバーにのみ表示する（未指定なら全員）
const NAV_ITEMS: { path: string; label: string; roles?: UserRole[] }[] = [
  { path: '/matches', label: '対戦決定', roles: WRITE_ROLES },
  { path: '/attendance', label: '出欠' },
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
 * lg 以上ではナビを並べ、ヘルプ・かるた会切り替え・ログアウトはアカウントメニューにまとめる。
 * lg 未満ではそれらをすべてメニューボタンで開閉するパネルにまとめる。
 * lg を境にするのは、ナビ項目が 8 つに増えてもロゴ・ナビ・アカウントメニューを 1 行に収められる幅のため。
 * 内側の幅・左右余白は本文と同じ PAGE_CONTAINER_CLASS にし、左右の端を本文とそろえる。
 */
export function Header({
  showAiConnections = false,
}: {
  /** アカウントメニューに AI 連携の項目を出すか（MCP が有効なときだけ true．サーバー側で判定して渡す） */
  showAiConnections?: boolean;
} = {}) {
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
    // この端末のセッションだけを消す（既定の global は AI 連携のセッションまで消し，つなぎ直しが要るため）
    await supabase.auth.signOut({ scope: 'local' });
    router.push('/login');
    router.refresh();
  }

  function navLinkClass(href: string) {
    return `whitespace-nowrap text-sm font-medium transition-colors hover:text-white ${HEADER_FOCUS_CLASS} ${
      // 帯の上では白と淡い緑の差だけでは現在のページが分かりにくいため，下線も付ける
      pathname.startsWith(href)
        ? 'text-white underline decoration-2 underline-offset-4'
        : 'text-header-foreground'
    }`;
  }

  return (
    <header className="bg-header">
      <div className={`${PAGE_CONTAINER_CLASS} flex items-center gap-6 py-3`}>
        <Link
          href={orgPath(orgId, '/matches')}
          onClick={closeMenu}
          className={`shrink-0 text-lg font-bold text-white ${HEADER_FOCUS_CLASS}`}
        >
          KarutaMatcher
        </Link>
        <nav aria-label="メインナビゲーション" className="hidden flex-1 items-center gap-5 lg:flex">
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
        <div className="hidden shrink-0 lg:block">
          <AccountMenu
            email={session.email}
            onLogout={handleLogout}
            showAiConnections={showAiConnections}
          />
        </div>
        <button
          ref={menuButtonRef}
          type="button"
          onClick={() => setIsMenuOpen((open) => !open)}
          aria-expanded={isMenuOpen}
          aria-controls={MOBILE_MENU_ID}
          aria-label={isMenuOpen ? 'メニューを閉じる' : 'メニューを開く'}
          className={`ml-auto rounded p-2 text-header-foreground hover:bg-white/10 hover:text-white lg:hidden ${HEADER_FOCUS_CLASS}`}
        >
          {isMenuOpen ? <CloseIcon className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}
        </button>
      </div>
      <div
        id={MOBILE_MENU_ID}
        hidden={!isMenuOpen}
        className={`${PAGE_CONTAINER_CLASS} border-t border-white/20 py-2 lg:hidden`}
      >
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
        <div className="mt-2 flex flex-col border-t border-white/20 pt-2">
          {accountLinkItems(showAiConnections).map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={closeMenu}
              className={`py-2 text-sm text-header-foreground hover:text-white ${HEADER_FOCUS_CLASS}`}
            >
              {item.label}
            </Link>
          ))}
          <button
            onClick={handleLogout}
            className={`py-2 text-left text-sm text-header-foreground hover:text-white ${HEADER_FOCUS_CLASS}`}
          >
            ログアウト
          </button>
        </div>
      </div>
    </header>
  );
}
