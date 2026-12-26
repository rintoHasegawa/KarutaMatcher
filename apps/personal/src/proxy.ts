import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { getLoginState } from '@/lib/auth/login-user';
import { guardStagingAccess } from '@/lib/auth/staging-protection';
import type { Database } from '@/types/database';
import { isDecodablePath, redirectPathFor } from '@personal/lib/route-access';

/** セッションの更新と，未ログインの人をログイン画面へ送る処理（データの絞り込みは lib/load-records.ts が行う） */
export async function proxy(request: NextRequest) {
  // かるた会アプリの staging と同じ保護（環境変数が無い本番・ローカルでは何もしない）
  const stagingDenied = await guardStagingAccess(request);
  if (stagingDenied) return stagingDenied;

  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const login = await getLoginState(supabase);

  // 認証サーバーにつながらないだけの人をログアウト扱いにしない（画面側が読み込み失敗と再試行を出す）
  if (login.status === 'unavailable') return response;

  const redirectPath = redirectPathFor(request.nextUrl.pathname, login.status === 'signed-in');
  if (!redirectPath) {
    if (isDecodablePath(request.nextUrl.pathname)) return response;
    // 存在しないパスとして扱い，「ページが見つかりません」の案内を出す
    const notFoundResponse = NextResponse.rewrite(new URL('/_not-found', request.url));
    response.cookies.getAll().forEach((cookie) => notFoundResponse.cookies.set(cookie));
    return notFoundResponse;
  }

  const url = request.nextUrl.clone();
  url.pathname = redirectPath;
  url.search = '';
  const redirectResponse = NextResponse.redirect(url);
  // 更新・削除したセッションの Cookie を，転送のときも落とさない
  response.cookies.getAll().forEach((cookie) => redirectResponse.cookies.set(cookie));
  return redirectResponse;
}

export const config = {
  matcher: [
    '/((?!_next|__nextjs_font|favicon.ico|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2|woff|ttf)$).*)',
  ],
};
