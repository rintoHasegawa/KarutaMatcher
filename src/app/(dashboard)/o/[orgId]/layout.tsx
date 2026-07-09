import { redirect } from 'next/navigation';

import { Header } from '@/components/layout/Header';
import { UndoToast } from '@/components/ui/UndoToast';
import { ORGANIZATIONS_PATH } from '@/constants/org';
import { AuthProvider } from '@/contexts/auth-context';
import { OrgProvider } from '@/contexts/org-context';
import { UndoProvider } from '@/contexts/undo-context';
import { fetchMembershipRole } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * かるた会スコープのレイアウト。
 * URL パスの orgId をアクティブ org とし、所属（memberships）を検証したうえで
 * その org でのロールを含むセッションと OrgContext を供給する。
 */
export default async function OrgLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ orgId: string }>;
}) {
  const { orgId } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  // アクティブ org への所属を検証し、その org でのロールを解決する
  const role = await fetchMembershipRole(supabase, user.id, orgId);

  // 所属していない org はアクセス不可。かるた会一覧へ戻す
  if (!role) {
    redirect(ORGANIZATIONS_PATH);
  }

  const session = {
    userId: user.id,
    orgId,
    role,
    email: user.email ?? '',
  };

  return (
    <AuthProvider session={session}>
      <OrgProvider orgId={orgId}>
        <UndoProvider>
          <Header />
          <main className="flex-1">{children}</main>
          <UndoToast />
        </UndoProvider>
      </OrgProvider>
    </AuthProvider>
  );
}
