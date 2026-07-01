import { redirect } from 'next/navigation';

import { createClient } from '@/lib/supabase/server';

import { OnboardingForm } from './OnboardingForm';

/**
 * かるた会作成オンボーディング画面。
 * Google / マジックリンクで認証は済んでいるが users 行が無い新規ユーザーが対象。
 * 未認証なら /login、既に users 行があれば /matches へ振り分ける。
 */
export default async function SignupPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: userData } = await supabase
    .from('users')
    .select('id')
    .eq('id', user.id)
    .single();

  if (userData) {
    redirect('/matches');
  }

  return (
    <>
      <h1 className="text-center text-2xl font-bold">かるた会を作成</h1>
      <p className="mt-2 text-center text-sm text-gray-600">
        かるた会名を入力すると、あなたがマスターとして登録されます
      </p>
      <OnboardingForm />
    </>
  );
}
