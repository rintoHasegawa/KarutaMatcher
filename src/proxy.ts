import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { HELP_PATH, isHelpSectionPath, LLMS_TXT_PATH } from '@/constants/help';
import { ORGANIZATIONS_PATH } from '@/constants/org';
import { PRIVACY_POLICY_PATH } from '@/constants/privacy';
import { guardStagingAccess } from '@/lib/auth/staging-protection';

export async function proxy(request: NextRequest) {
  // staging の保護は公開ルート・API を含む全ルートに先にかける（本番・ローカルでは何もしない）．
  // 未認証のリクエストで Supabase に問い合わせないよう，ログイン判定より前に行う
  const stagingDenied = await guardStagingAccess(request);
  if (stagingDenied) return stagingDenied;

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  // 認証不要なルート（プライバシーポリシーは OAuth 同意画面から未ログインで参照されるため公開する。
  // 使い方ガイドと AI 向けテキストは Cookie を持たない AI クライアントからも取得されるため公開する。
  // ガイドの節のページは実在する節のパスだけを公開し、それ以外の /help/* は未ログインならログインへ送る）
  const isPublicRoute =
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === PRIVACY_POLICY_PATH ||
    pathname === HELP_PATH ||
    isHelpSectionPath(pathname) ||
    pathname === LLMS_TXT_PATH ||
    pathname.startsWith('/auth/');

  // API ルートは各ハンドラー内で認証チェックする
  const isApiRoute = pathname.startsWith('/api/');

  // 未認証 → ログインページへリダイレクト
  if (!user && !isPublicRoute && !isApiRoute) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('redirectTo', pathname);
    return NextResponse.redirect(url);
  }

  // 認証済み → /login からかるた会一覧ハブへリダイレクトする。
  // アクティブ org は URL パス（/o/[orgId]）で表現するため、まずハブへ送り選ばせる。
  if (user && pathname === '/login') {
    const url = request.nextUrl.clone();
    url.pathname = ORGANIZATIONS_PATH;
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    '/((?!_next|__nextjs_font|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2|woff|ttf)$).*)',
  ],
};
