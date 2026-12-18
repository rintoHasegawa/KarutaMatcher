/**
 * OAuth サーバー（AI クライアント向け）の統合テスト用ヘルパー（ローカル Supabase の実 Auth を叩く）。
 *
 * oauth_client_read_only.test.ts / reject_password_login_hook.test.ts から使う。
 * OAuth のトークンは本物のフロー（動的クライアント登録 → 認可 → 同意 → トークン交換）で取得する
 * （supabase/config.toml の [auth.oauth_server] が有効であること）．
 * 同意画面（アプリの /oauth/consent）の代わりに，利用者のトークンで同意の API を直接呼ぶ．
 */
import { createHash, randomBytes } from 'node:crypto';

import { expect } from 'vitest';

import { ANON_KEY, SUPABASE_URL, type TestUser } from './audit-test-helpers';

export const AUTH_URL = `${SUPABASE_URL}/auth/v1`;
const REDIRECT_URI = 'http://127.0.0.1:9/oauth-test-callback';

export interface OAuthTokens {
  clientId: string;
  accessToken: string;
  refreshToken: string;
}

/**
 * 本物の OAuth フローで，user の同意を得た OAuth のトークンを取得する．
 * 登録したクライアントの ID は，途中で失敗しても後で消せるよう clientsToDelete に積む
 * （呼び出し側の afterAll で admin.auth.admin.oauth.deleteClient する）
 */
export async function obtainOAuthToken(
  user: TestUser,
  clientsToDelete: string[],
): Promise<OAuthTokens> {
  // 1. 動的クライアント登録（AI クライアントが自分で登録するのと同じ）
  const reg = await fetch(`${AUTH_URL}/oauth/clients/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: `oauth-test-${crypto.randomUUID().slice(0, 8)}`,
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: 'none',
    }),
  });
  expect(reg.status, '[auth.oauth_server] が有効で動的登録を許可していること').toBe(201);
  const { client_id: clientId } = (await reg.json()) as { client_id: string };
  clientsToDelete.push(clientId);

  // 2. 認可（PKCE）．Supabase Auth は同意画面（authorization_url_path）へ送る
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: 'openid email',
  });
  const authorize = await fetch(`${AUTH_URL}/oauth/authorize?${params}`, { redirect: 'manual' });
  expect(authorize.status).toBe(302);
  const authorizationId = new URL(authorize.headers.get('location')!).searchParams.get(
    'authorization_id',
  );
  expect(authorizationId).toBeTruthy();

  // 3. 同意（同意画面が呼ぶのと同じ API を，利用者のトークンで呼ぶ）．
  //    先に詳細を取得する（getAuthorizationDetails 相当．ここで認可リクエストが利用者に結びつき，
  //    取得せずに同意すると 404 になる）
  const userHeaders = {
    apikey: ANON_KEY,
    Authorization: `Bearer ${user.token}`,
    'Content-Type': 'application/json',
  };
  const details = await fetch(`${AUTH_URL}/oauth/authorizations/${authorizationId}`, {
    headers: userHeaders,
  });
  expect(details.status).toBe(200);
  const consent = await fetch(`${AUTH_URL}/oauth/authorizations/${authorizationId}/consent`, {
    method: 'POST',
    headers: userHeaders,
    body: JSON.stringify({ action: 'approve' }),
  });
  expect(consent.status).toBe(200);
  const { redirect_url: redirectUrl } = (await consent.json()) as { redirect_url: string };
  const code = new URL(redirectUrl).searchParams.get('code');
  expect(code).toBeTruthy();

  // 4. トークン交換
  const token = await fetch(`${AUTH_URL}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code!,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
    }),
  });
  expect(token.status).toBe(200);
  const body = (await token.json()) as { access_token: string; refresh_token: string };
  return { clientId, accessToken: body.access_token, refreshToken: body.refresh_token };
}

/** JWT のペイロードを読む（検証はしない．クレームの確認用） */
export function decodeClaims(jwt: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
}
