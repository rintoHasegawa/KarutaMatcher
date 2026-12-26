import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';

import { createClient } from '@/lib/supabase/server';
import { LOGIN_ERROR_PATH, ROUTES } from '@personal/constants/routes';

/**
 * Google ログインの戻り先（PKCE のコードをセッションに交換する）．
 * 転送先は固定の相対パスだけにする．開いているホストとポートのまま戻り，外部サイトへも飛ばされない
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  // ログインをやめたときや，期限切れのリンクを開いたとき
  if (!code) redirect(LOGIN_ERROR_PATH);

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    console.error('Failed to exchange code for session:', error);
    redirect(LOGIN_ERROR_PATH);
  }
  redirect(ROUTES.home);
}
