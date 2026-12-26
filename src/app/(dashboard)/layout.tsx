import { redirect } from 'next/navigation';

import { getLoginUser } from '@/lib/auth/login-user';
import { createClient } from '@/lib/supabase/server';

/**
 * ダッシュボード共通レイアウト（認証チェックのみ）。
 * アクティブなかるた会に依存する UI（Header・セッション）は
 * o/[orgId]/layout.tsx で組み立てる。ここは未認証を /login へ弾くだけ。
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();

  const user = await getLoginUser(supabase);

  if (!user) {
    redirect('/login');
  }

  return <>{children}</>;
}
