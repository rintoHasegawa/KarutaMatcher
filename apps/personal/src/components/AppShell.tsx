'use client';

import { useEffect } from 'react';

import { APP_NAME } from '@personal/constants/app';
import { opponentIdOf, ROUTES } from '@personal/constants/routes';
import { useNavigation } from '@personal/contexts/navigation-context';
import { useRecords } from '@personal/contexts/records-context';

import { HistoryScreen } from './history/HistoryScreen';
import { MainNav } from './MainNav';
import { OpponentDetailScreen } from './opponents/OpponentDetailScreen';
import { OpponentsScreen } from './opponents/OpponentsScreen';
import { PageHeader } from './PageHeader';
import { SettingsScreen } from './settings/SettingsScreen';
import { SummaryScreen } from './summary/SummaryScreen';
import { TrendScreen } from './trend/TrendScreen';

/** パスごとの画面（題名は app/(app)/ の各 page.tsx の metadata と合わせる） */
const SCREENS: Record<string, { title: string; Screen: () => React.ReactNode }> = {
  [ROUTES.home]: { title: '成績', Screen: SummaryScreen },
  [ROUTES.trend]: { title: '推移', Screen: TrendScreen },
  [ROUTES.history]: { title: '対戦履歴', Screen: HistoryScreen },
  [ROUTES.opponents]: { title: '相手別の成績', Screen: OpponentsScreen },
  [ROUTES.settings]: { title: 'その他', Screen: SettingsScreen },
};

/** ログインした人の画面の枠と中身．スマホではナビゲーションを画面の下に，広い画面では上に置く */
export function AppShell() {
  const { pathname } = useNavigation();
  const { refresh, refreshing, refreshFailed, isFilterReady } = useRecords();
  const opponentId = opponentIdOf(pathname);
  const screen = SCREENS[pathname];
  const title = opponentId === null ? screen?.title : '相手との成績';

  useEffect(() => {
    if (title) document.title = `${title} | ${APP_NAME}`;
  }, [title]);

  return (
    <>
      <PageHeader>
        <button
          type="button"
          onClick={refresh}
          disabled={refreshing}
          className="-mr-3 min-h-12 px-3 text-sm text-header-foreground disabled:opacity-70"
        >
          {refreshing ? '更新中...' : '更新'}
        </button>
      </PageHeader>
      <MainNav />
      {/* 下の余白は，固定したナビゲーションに最後の行が隠れないようにするため */}
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] md:pb-10">
        {refreshFailed && (
          <p
            role="alert"
            className="sticky top-2 z-10 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm leading-6 text-red-700"
          >
            更新できませんでした。前に読み込んだ成績を表示しています。通信の状態を確認して、右上の「更新」を押してください。
          </p>
        )}
        {!isFilterReady ? (
          <p role="status" className="py-10 text-center text-sm text-gray-500">
            読み込み中...
          </p>
        ) : opponentId !== null ? (
          <OpponentDetailScreen opponentId={opponentId} />
        ) : (
          screen && <screen.Screen />
        )}
      </main>
    </>
  );
}
