import { NextRequest, NextResponse } from 'next/server';

import { ORGANIZATIONS_PATH } from '@/constants/org';
import { createClient } from '@/lib/supabase/server';

/**
 * 認証コールバック（PKCE コードをセッションに交換する）。
 * Google OAuth・マジックリンク・メンバー招待のいずれも同じ exchangeCodeForSession で処理できる。
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  const redirectTo = searchParams.get('redirectTo') ?? ORGANIZATIONS_PATH;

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
