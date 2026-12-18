import { NextRequest, NextResponse } from 'next/server';

import { safeRedirectPath } from '@/lib/auth/safe-redirect';
import { createClient } from '@/lib/supabase/server';

/**
 * 認証コールバック（PKCE コードをセッションに交換する）。
 * Google OAuth・マジックリンク・メンバー招待のいずれも同じ exchangeCodeForSession で処理できる。
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  // 戻り先はアプリ内のパスに限る（`@host` 等で外部サイトへ飛ばされるのを防ぐ）
  const redirectTo = safeRedirectPath(searchParams.get('redirectTo'), origin);

  // code が無い場合は不正・期限切れリンクとみなしログインへ戻す
  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=auth`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    console.error('Failed to exchange code for session:', error);
    return NextResponse.redirect(`${origin}/login?error=auth`);
  }

  return NextResponse.redirect(`${origin}${redirectTo}`);
}
