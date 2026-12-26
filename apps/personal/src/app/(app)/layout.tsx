import { redirect } from 'next/navigation';

import { createClient } from '@/lib/supabase/server';
import { AppShell } from '@personal/components/AppShell';
import { LoadErrorNotice } from '@personal/components/LoadErrorNotice';
import { NotLinkedNotice } from '@personal/components/NotLinkedNotice';
import { ROUTES } from '@personal/constants/routes';
import { NavigationProvider } from '@personal/contexts/navigation-context';
import { RecordsProvider } from '@personal/contexts/records-context';
import { ScreenStateProvider } from '@personal/contexts/screen-state-context';
import { loadPersonalRecords } from '@personal/lib/load-records';

/**
 * ログインした人の画面の共通の枠．
 * 記録はここで 1 回だけ読む．画面は AppShell が URL に合わせて出し，切り替えや絞り込みでは通信しない
 * （手元の自分の記録から計算する）．各 page.tsx は，URL を直接開けるようにすることと題名だけを受け持つ
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const result = await loadPersonalRecords(await createClient());

  switch (result.status) {
    case 'signed-out':
      redirect(ROUTES.login);
    case 'error':
      return <LoadErrorNotice />;
    case 'not-linked':
      return <NotLinkedNotice clubNames={result.clubNames} />;
    case 'ok':
      return (
        <RecordsProvider initialRecords={result.records}>
          <NavigationProvider>
            <ScreenStateProvider>
              <AppShell />
              {children}
            </ScreenStateProvider>
          </NavigationProvider>
        </RecordsProvider>
      );
  }
}
