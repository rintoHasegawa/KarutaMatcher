import { redirect } from 'next/navigation';

import { Header } from '@/components/layout/Header';
import { PresenceBar } from '@/components/layout/PresenceBar';
import { ORGANIZATIONS_PATH } from '@/constants/org';
import { AuthProvider } from '@/contexts/auth-context';
import { OrgProvider } from '@/contexts/org-context';
import { RealtimeProvider } from '@/contexts/realtime-context';
import { fetchMembershipRole } from '@/lib/auth/session';
import { isMcpEnabled } from '@/lib/mcp/config';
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

  // 在席表示の名前は変更履歴の操作者名（resolveUserNames）と同じ決め方にそろえる
  const meta = user.user_metadata ?? {};
  const displayName =
    (typeof meta.full_name === 'string' && meta.full_name) ||
    (typeof meta.name === 'string' && meta.name) ||
    session.email;

  return (
    <AuthProvider session={session}>
      <OrgProvider orgId={orgId}>
        <RealtimeProvider orgId={orgId} userId={user.id} displayName={displayName}>
          <Header showAiConnections={isMcpEnabled()} />
          <PresenceBar />
          <main className="flex-1">{children}</main>
        </RealtimeProvider>
      </OrgProvider>
    </AuthProvider>
  );
}
