import { NextRequest, NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';

/** メール確認後のコールバック（認証コードをセッションに交換） */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  const redirectTo = searchParams.get('redirectTo') ?? '/matches';

  if (code) {
    const supabase = await createClient();
    await supabase.auth.exchangeCodeForSession(code);
  }

  return NextResponse.redirect(`${origin}${redirectTo}`);
}
