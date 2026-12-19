import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { isAttendanceAnswerPath } from '@/constants/attendance';
import { HELP_PATH, isHelpSectionPath, LLMS_TXT_PATH } from '@/constants/help';
import {
  OAUTH_CONSENT_DECISION_PATH,
  OAUTH_CONSENT_PATH,
  PROTECTED_RESOURCE_METADATA_PATH,
} from '@/constants/mcp';
import { ORGANIZATIONS_PATH } from '@/constants/org';
import { PRIVACY_POLICY_PATH } from '@/constants/privacy';
import { guardStagingAccess } from '@/lib/auth/staging-protection';
import { isMcpEnabled } from '@/lib/mcp/config';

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
  // ガイドの節のページは実在する節のパスだけを公開し、それ以外の /help/* は未ログインならログインへ送る。
  // 出欠の回答用ページ /a/<トークン> はアカウントを持たないメンバーが回答するため公開する．Issue #274）
  const isPublicRoute =
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === PRIVACY_POLICY_PATH ||
    pathname === HELP_PATH ||
    isHelpSectionPath(pathname) ||
    pathname === LLMS_TXT_PATH ||
    isAttendanceAnswerPath(pathname) ||
    pathname.startsWith('/auth/');

  // API ルートは各ハンドラー内で認証チェックする（MCP サーバー /api/mcp も Bearer トークンで自ら認証する）
  const isApiRoute = pathname.startsWith('/api/');

  // 保護リソースのメタデータは Cookie を持たない AI クライアントが読むため公開する（MCP が無効ならルートが 404 を返す）
  const isProtectedResourceMetadata =
    pathname === PROTECTED_RESOURCE_METADATA_PATH ||
    pathname.startsWith(`${PROTECTED_RESOURCE_METADATA_PATH}/`);

  // 同意画面はログイン必須．ただし MCP が無効のときはログインへ送らず，ページに 404 を返させる
  const isOAuthConsent = pathname === OAUTH_CONSENT_PATH;
  const isDisabledMcpRoute = isOAuthConsent && !isMcpEnabled();

  // 同意の決定（POST）は API と同じくハンドラー内で認証・同一オリジンを確かめる（ログインへの転送で POST を送り直させない）
  const isOAuthConsentDecision = pathname === OAUTH_CONSENT_DECISION_PATH;

  // 未認証 → ログインページへリダイレクト
  if (
    !user &&
    !isPublicRoute &&
    !isApiRoute &&
    !isProtectedResourceMetadata &&
    !isDisabledMcpRoute &&
    !isOAuthConsentDecision
  ) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    // 同意画面は authorization_id（クエリ）を失うと認可を続けられないため，クエリごと戻り先にする
    url.searchParams.set('redirectTo', isOAuthConsent ? `${pathname}${request.nextUrl.search}` : pathname);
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
