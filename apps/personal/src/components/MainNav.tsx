'use client';

import { ROUTES } from '@personal/constants/routes';
import { useNavigation } from '@personal/contexts/navigation-context';

import { ScreenLink } from './ScreenLink';

/** ナビゲーションの項目（アイコンは 24×24 の線画のパス） */
const NAV_ITEMS = [
  { href: ROUTES.home, label: '成績', icon: 'M5 20V11M12 20V4M19 20v-6' },
  { href: ROUTES.trend, label: '推移', icon: 'M3 17l6-6 4 4 8-9M15 6h6v6' },
  {
    href: ROUTES.history,
    label: '履歴',
    icon: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  },
  {
    href: ROUTES.opponents,
    label: '相手',
    icon: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 3.5a4 4 0 0 1 0 7M19 14.5a5 5 0 0 1 3 4.5v2',
  },
  { href: ROUTES.settings, label: 'その他', icon: 'M4 6h16M4 12h16M4 18h16' },
] as const;

function isCurrent(pathname: string, href: string): boolean {
  return href === ROUTES.home ? pathname === href : pathname.startsWith(href);
}

/** 画面の切り替え．スマホでは親指の届く画面の下に固定する */
export function MainNav() {
  const { pathname } = useNavigation();
  return (
    <nav
      aria-label="メインナビゲーション"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-gray-200 bg-surface pb-[env(safe-area-inset-bottom)] md:static md:border-t-0 md:border-b md:pb-0"
    >
      <ul className="mx-auto flex w-full max-w-3xl">
        {NAV_ITEMS.map(({ href, label, icon }) => {
          const current = isCurrent(pathname, href);
          return (
            <li key={href} className="flex-1">
              <ScreenLink
                href={href}
                aria-current={current ? 'page' : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs md:min-h-12 md:flex-row md:gap-2 md:text-sm ${
                  current ? 'font-bold text-accent' : 'text-gray-600'
                }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="h-6 w-6 fill-none stroke-current md:h-5 md:w-5"
                  strokeWidth={current ? 2.5 : 2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={icon} />
                </svg>
                {label}
              </ScreenLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
