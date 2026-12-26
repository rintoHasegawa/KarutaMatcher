import { NextRequest, NextResponse } from 'next/server';

import { OAUTH_AUTHORIZATION_ID_PARAM, OAUTH_CONSENT_MESSAGES } from '@/constants/mcp';
import { getLoginUser } from '@/lib/auth/login-user';
import { isMcpEnabled } from '@/lib/mcp/config';
import {
  isSafeRedirectUrl,
  isSameOriginRequest,
  isValidAuthorizationId,
} from '@/lib/mcp/oauth-consent';
import { createClient } from '@/lib/supabase/server';

/** 決定の後に AI クライアントへ戻す（POST の後なので 303 で GET に切り替える） */
const SEE_OTHER = 303;

function plainError(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/**
 * 同意画面の「許可する」「拒否する」（POST．フォームの decision = approve | deny と authorization_id）。
 * CSRF 対策として同じオリジンからの送信だけを受け付ける。決定は Supabase Auth に伝え，
 * 返ってきた戻り先（AI クライアントの redirect URI．許可なら認可コード，拒否なら access_denied 付き）へ送る。
 * MCP_ENABLED が "true" でなければ 404
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (!isMcpEnabled()) {
    return new Response(null, { status: 404 });
  }

  if (!isSameOriginRequest(request.headers, request.nextUrl.origin)) {
    return plainError('Forbidden', 403);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return plainError(OAUTH_CONSENT_MESSAGES.invalidRequest, 400);
  }
  const authorizationId = form.get(OAUTH_AUTHORIZATION_ID_PARAM);
  const decision = form.get('decision');

  if (!isValidAuthorizationId(authorizationId) || (decision !== 'approve' && decision !== 'deny')) {
    return plainError(OAUTH_CONSENT_MESSAGES.invalidRequest, 400);
  }

  const supabase = await createClient();
  const user = await getLoginUser(supabase);

  if (!user) {
    return plainError('認証が必要です', 401);
  }

  // サーバー側ではブラウザの自動遷移は起きないが，戻り先を自分で検証してから送るため明示する
  const { data, error } =
    decision === 'approve'
      ? await supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });

  if (error || !data || !isSafeRedirectUrl(data.redirect_url)) {
    console.error('Failed to submit OAuth consent decision:', error);
    return plainError(OAUTH_CONSENT_MESSAGES.fetchFailed, 400);
  }

  return NextResponse.redirect(data.redirect_url, SEE_OTHER);
}
