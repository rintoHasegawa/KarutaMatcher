import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import {
  OAuthConsentMessage,
  OAuthConsentView,
} from '@/features/ai-connect/components/OAuthConsentView';
import {
  OAUTH_AUTHORIZATION_ID_PARAM,
  OAUTH_CONSENT_MESSAGES,
  OAUTH_CONSENT_PATH,
} from '@/constants/mcp';
import { getLoginUser } from '@/lib/auth/login-user';
import { isMcpEnabled } from '@/lib/mcp/config';
import { isSafeRedirectUrl, isValidAuthorizationId } from '@/lib/mcp/oauth-consent';
import { createClient } from '@/lib/supabase/server';

// 有効・無効（環境変数）とログイン状態をリクエスト時に決めるため，静的化しない
// （静的化されるとビルド時の MCP_ENABLED で 404 が固定される）
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'AI クライアントの接続 | KarutaMatcher',
};

/**
 * OAuth の同意画面（Supabase Auth の OAuth 2.1 サーバーが AI クライアントの認可の途中で送ってくる）。
 * ログイン必須（未ログインは authorization_id を保ったままログインへ送る．proxy でも同じ扱い）。
 * 以前に許可済みで Supabase Auth が戻り先（redirect_url）を返したときは，同意を求めずにそのまま戻す。
 * MCP_ENABLED が "true" でなければ 404
 */
export default async function OAuthConsentPage({ searchParams }: PageProps<'/oauth/consent'>) {
  if (!isMcpEnabled()) notFound();

  const params = await searchParams;
  const raw = params[OAUTH_AUTHORIZATION_ID_PARAM];
  const authorizationId = typeof raw === 'string' ? raw : null;

  const supabase = await createClient();
  const user = await getLoginUser(supabase);

  if (!user) {
    const back = authorizationId
      ? `${OAUTH_CONSENT_PATH}?${new URLSearchParams({ [OAUTH_AUTHORIZATION_ID_PARAM]: authorizationId })}`
      : OAUTH_CONSENT_PATH;
    redirect(`/login?${new URLSearchParams({ redirectTo: back })}`);
  }

  if (!isValidAuthorizationId(authorizationId)) {
    return <ConsentLayout><OAuthConsentMessage message={OAUTH_CONSENT_MESSAGES.invalidRequest} /></ConsentLayout>;
  }

  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);

  if (error || !data) {
    console.error('Failed to get OAuth authorization details:', error);
    return <ConsentLayout><OAuthConsentMessage message={OAUTH_CONSENT_MESSAGES.fetchFailed} /></ConsentLayout>;
  }

  // 以前に許可済み（同意が不要）なら，Supabase Auth が認可コード付きの戻り先を返す
  if (!('authorization_id' in data)) {
    if (isSafeRedirectUrl(data.redirect_url)) redirect(data.redirect_url);
    console.error('Unsafe OAuth redirect URL was returned');
    return <ConsentLayout><OAuthConsentMessage message={OAUTH_CONSENT_MESSAGES.fetchFailed} /></ConsentLayout>;
  }

  return (
    <ConsentLayout>
      <OAuthConsentView
        authorizationId={data.authorization_id}
        clientName={data.client.name}
        clientUri={data.client.uri}
        redirectUri={data.redirect_uri}
        scope={data.scope}
        userEmail={data.user.email ?? user.email ?? ''}
      />
    </ConsentLayout>
  );
}

function ConsentLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center px-4 py-12">
      <div className="w-full max-w-lg">{children}</div>
    </div>
  );
}
