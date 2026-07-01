import { redirect } from 'next/navigation';

import { Header } from '@/components/layout/Header';
import { UndoToast } from '@/components/ui/UndoToast';
import { AuthProvider } from '@/contexts/auth-context';
import { UndoProvider } from '@/contexts/undo-context';
import { createClient } from '@/lib/supabase/server';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: userData } = await supabase
    .from('users')
    .select('org_id, role')
    .eq('id', user.id)
    .single();

  // 認証済みだが所属が無い新規ユーザーはオンボーディング（かるた会作成）へ誘導する
  if (!userData) {
    redirect('/signup');
  }

  const session = {
    userId: user.id,
    orgId: userData.org_id,
    role: userData.role as 'admin' | 'master' | 'editor' | 'viewer',
    email: user.email ?? '',
  };

  return (
    <AuthProvider session={session}>
      <UndoProvider>
        <Header />
        <main className="flex-1">{children}</main>
        <UndoToast />
      </UndoProvider>
    </AuthProvider>
  );
}
