// @vitest-environment node
/**
 * パスワードのログインの拒否（Custom Access Token Hook）の統合テスト（ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 対象: supabase/migrations/20261218060334_reject_password_login_hook.sql と
 *       supabase/config.toml の [auth.hook.custom_access_token]
 * 仕様: docs/05_TECH/TECH_01_MCPサーバー設計.md「パスワードのログインの拒否」，SPEC_02「認証方式」
 *   - パスワードのログイン（grant_type=password）は 403 でトークンを返さない
 *   - 抜け道（OAuth のトークンで PUT /auth/v1/user にパスワードを設定 → パスワードのログイン）も 403
 *   - フックを入れる前のパスワードのセッション（amr に password）のリフレッシュも 403
 *   - マジックリンク・招待の検証とリフレッシュ，OAuth のトークン交換・リフレッシュは通る（client_id は残る）
 *   - フックの関数は supabase_auth_admin だけが実行できる
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 * psql による検証は docker が使えないときだけスキップする。
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ANON_KEY,
  SUPABASE_URL,
  admin,
  createTestUser,
  deleteUsers,
  psql,
  psqlAvailable,
  signInWithMagicLink,
  type TestUser,
} from './audit-test-helpers';
import { AUTH_URL, type OAuthTokens, decodeClaims, obtainOAuthToken } from './oauth-test-helpers';

const PASSWORD = 'hook-test-password-1234';

interface TokenResponse {
  status: number;
  body: Record<string, unknown>;
}

/** Supabase Auth の /token（パスワードのログイン・リフレッシュ）を直接呼ぶ */
async function postToken(
  grantType: 'password' | 'refresh_token',
  payload: Record<string, string>,
): Promise<TokenResponse> {
  const res = await fetch(`${AUTH_URL}/token?grant_type=${grantType}`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** OAuth サーバーのトークンエンドポイントでリフレッシュする（AI クライアントのリフレッシュ） */
async function refreshOAuth(tokens: OAuthTokens): Promise<TokenResponse> {
  const res = await fetch(`${AUTH_URL}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: tokens.clientId,
    }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

function amrMethods(accessToken: string): string[] {
  const amr = (decodeClaims(accessToken).amr ?? []) as { method: string }[];
  return amr.map((a) => a.method);
}

/** 拒否されたときの共通の確認: 403・トークンが返らない・フックのメッセージ */
function expectRejected(res: TokenResponse): void {
  expect(res.status).toBe(403);
  expect(res.body.access_token).toBeUndefined();
  expect(res.body.refresh_token).toBeUndefined();
  expect(JSON.stringify(res.body)).toContain('Password sign-in is disabled');
}

const usersToDelete: string[] = [];
const clientsToDelete: string[] = [];

afterAll(async () => {
  for (const id of clientsToDelete) await admin.auth.admin.oauth.deleteClient(id);
  await deleteUsers(usersToDelete);
});

describe('パスワードのログイン', () => {
  it('メールアドレスが確認済みで正しいパスワードを持つユーザーでも 403 になり，トークンは返らない', async () => {
    const email = `hook-pw-${crypto.randomUUID()}@example.test`;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    expect(error).toBeNull();
    usersToDelete.push(data!.user!.id);

    expectRejected(await postToken('password', { email, password: PASSWORD }));
  });

  it('supabase-js の signInWithPassword でもセッションは得られない', async () => {
    const email = `hook-pw-js-${crypto.randomUUID()}@example.test`;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    expect(error).toBeNull();
    usersToDelete.push(data!.user!.id);

    const anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const signIn = await anon.auth.signInWithPassword({ email, password: PASSWORD });
    expect(signIn.error).not.toBeNull();
    expect(signIn.error!.status).toBe(403);
    expect(signIn.data.session).toBeNull();
  });
});

describe('抜け道: OAuth のトークンでパスワードを設定してからパスワードのログイン', () => {
  let user: TestUser;
  let oauth: OAuthTokens;

  beforeAll(async () => {
    user = await createTestUser('hook-loophole');
    usersToDelete.push(user.id);
    oauth = await obtainOAuthToken(user, clientsToDelete);
  });

  it('パスワードの設定（PUT /auth/v1/user）は通るが，そのパスワードでのログインは 403 になる', async () => {
    const put = await fetch(`${AUTH_URL}/user`, {
      method: 'PUT',
      headers: {
        apikey: ANON_KEY,
        Authorization: `Bearer ${oauth.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password: PASSWORD }),
    });
    // 仕様上，設定そのものは塞げない（TECH_01「既知の制約」）．塞ぐのはログインの方
    expect(put.status).toBe(200);

    expectRejected(await postToken('password', { email: user.email, password: PASSWORD }));
  });
});

describe('パスワード以外のログインは通る', () => {
  it('マジックリンクの検証で得たセッションは amr が password でなく，リフレッシュも通る', async () => {
    const user = await createTestUser('hook-magiclink');
    usersToDelete.push(user.id);
    const session = await signInWithMagicLink(user.email);
    expect(amrMethods(session.access_token)).not.toContain('password');

    const refreshed = await postToken('refresh_token', { refresh_token: session.refresh_token });
    expect(refreshed.status).toBe(200);
    expect(typeof refreshed.body.access_token).toBe('string');
    expect(decodeClaims(refreshed.body.access_token as string).sub).toBe(user.id);
  });

  it('招待（generateLink の invite）の検証で得たセッションと，そのリフレッシュが通る', async () => {
    const email = `hook-invite-${crypto.randomUUID()}@example.test`;
    // 招待のリンクを作るとユーザーも作られる（後始末用に控える）
    const session = await signInWithMagicLink(email, 'invite');
    const userId = decodeClaims(session.access_token).sub as string;
    usersToDelete.push(userId);
    expect(amrMethods(session.access_token)).not.toContain('password');

    const refreshed = await postToken('refresh_token', { refresh_token: session.refresh_token });
    expect(refreshed.status).toBe(200);
    expect(decodeClaims(refreshed.body.access_token as string).sub).toBe(userId);
  });

  it('OAuth のトークン交換・リフレッシュが通り，リフレッシュ後も client_id が残る', async () => {
    const user = await createTestUser('hook-oauth');
    usersToDelete.push(user.id);
    const oauth = await obtainOAuthToken(user, clientsToDelete);
    const claims = decodeClaims(oauth.accessToken);
    expect(claims.client_id).toBe(oauth.clientId);
    expect(claims.sub).toBe(user.id);
    expect(amrMethods(oauth.accessToken)).not.toContain('password');

    const refreshed = await refreshOAuth(oauth);
    expect(refreshed.status).toBe(200);
    const refreshedClaims = decodeClaims(refreshed.body.access_token as string);
    expect(refreshedClaims.client_id).toBe(oauth.clientId);
    expect(refreshedClaims.sub).toBe(user.id);
  });
});

describe.skipIf(!psqlAvailable)('フックを入れる前のパスワードのセッション', () => {
  it('amr に password が残るセッションはリフレッシュで 403 になる', async () => {
    // フックの導入前にパスワードでログインしたセッションを，セッションの認証方式の記録
    // （auth.mfa_amr_claims．amr クレームの元）を password に書き換えて再現する
    const user = await createTestUser('hook-legacy');
    usersToDelete.push(user.id);
    const session = await signInWithMagicLink(user.email);
    const sessionId = decodeClaims(session.access_token).session_id as string;
    expect(sessionId).toBeTruthy();
    psql(`
      UPDATE auth.mfa_amr_claims SET authentication_method = 'password'
      WHERE session_id = '${sessionId}';
    `);

    expectRejected(await postToken('refresh_token', { refresh_token: session.refresh_token }));
  });
});

// ------------------------------------------------------------
// フックの関数（psql で直接確かめる）
// ------------------------------------------------------------

const FN = 'public.reject_password_login_access_token(jsonb)';

describe.skipIf(!psqlAvailable)('reject_password_login_access_token の実行権限', () => {
  it('supabase_auth_admin だけが実行でき，anon・authenticated・service_role・PUBLIC は実行できない', () => {
    const out = psql(`
      SELECT r || ':' || has_function_privilege(r, '${FN}', 'EXECUTE')
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'supabase_auth_admin']) AS r
      ORDER BY r;
    `);
    expect(out.split('\n')).toEqual([
      'anon:false',
      'authenticated:false',
      'service_role:false',
      'supabase_auth_admin:true',
    ]);

    // PUBLIC（全ロール）への付与が残っていない
    const publicGrant = psql(`
      SELECT count(*) FROM pg_proc p, aclexplode(p.proacl) a
      WHERE p.oid = '${FN}'::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE';
    `);
    expect(publicGrant).toBe('0');
  });

  it('SECURITY INVOKER で，search_path が空に固定されている', () => {
    const out = psql(`
      SELECT p.prosecdef || '|' || array_to_string(p.proconfig, ',')
      FROM pg_proc p WHERE p.oid = '${FN}'::regprocedure;
    `);
    expect(out).toBe('false|search_path=""');
  });

  it('PostgREST の RPC からは呼べない（anon・利用者のトークン）', async () => {
    const user = await createTestUser('hook-rpc');
    usersToDelete.push(user.id);
    const event = { user_id: user.id, claims: {}, authentication_method: 'otp' };
    for (const token of [ANON_KEY, user.token]) {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/reject_password_login_access_token`, {
        method: 'POST',
        headers: {
          apikey: ANON_KEY,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ event }),
      });
      expect(res.status).not.toBe(200);
    }
  });
});

describe.skipIf(!psqlAvailable)('reject_password_login_access_token の入出力', () => {
  /**
   * フックを直接呼び，結果の jsonb を返す．psql の postgres は supabase_auth_admin へ SET ROLE できないため，
   * 関数の所有者（postgres）として呼ぶ（実行権限は上の has_function_privilege で確かめる）
   */
  function callHook(event: Record<string, unknown>): Record<string, unknown> {
    const json = JSON.stringify(event).replace(/'/g, "''");
    const out = psql(`
      BEGIN;
      SELECT public.reject_password_login_access_token('${json}'::jsonb);
      ROLLBACK;
    `);
    const line = out.split('\n').find((l) => l.startsWith('{'));
    return JSON.parse(line!);
  }

  function makeEvent(
    authenticationMethod: string,
    amr: { method: string; timestamp: number }[],
    extraClaims: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      user_id: '00000000-0000-0000-0000-000000000001',
      authentication_method: authenticationMethod,
      claims: {
        sub: '00000000-0000-0000-0000-000000000001',
        role: 'authenticated',
        aud: 'authenticated',
        amr,
        ...extraClaims,
      },
    };
  }

  const ts = 1766000000;

  it.each([
    [
      'authentication_method が password',
      makeEvent('password', [{ method: 'password', timestamp: ts }]),
    ],
    ['authentication_method が password（amr はまだ空）', makeEvent('password', [])],
    [
      'token_refresh で amr に password を含む',
      makeEvent('token_refresh', [{ method: 'password', timestamp: ts }]),
    ],
    [
      'token_refresh で amr に otp と password を含む',
      makeEvent('token_refresh', [
        { method: 'otp', timestamp: ts },
        { method: 'password', timestamp: ts },
      ]),
    ],
  ])('%s → 403 のエラーを返す', (_label, event) => {
    const result = callHook(event);
    expect(result).toEqual({
      error: {
        http_code: 403,
        message: expect.stringContaining('Password sign-in is disabled'),
      },
    });
  });

  it.each([
    [
      'OAuth サーバーのトークン交換（oauth_provider/authorization_code）',
      makeEvent(
        'oauth_provider/authorization_code',
        [{ method: 'oauth_provider/authorization_code', timestamp: ts }],
        {
          client_id: 'test-client',
        },
      ),
    ],
    ['マジックリンク（magiclink）', makeEvent('magiclink', [{ method: 'otp', timestamp: ts }])],
    ['OTP（otp）', makeEvent('otp', [{ method: 'otp', timestamp: ts }])],
    ['招待（invite）', makeEvent('invite', [{ method: 'otp', timestamp: ts }])],
    ['Google ログイン（oauth）', makeEvent('oauth', [{ method: 'oauth', timestamp: ts }])],
    [
      'token_refresh で amr が password 以外',
      makeEvent('token_refresh', [{ method: 'otp', timestamp: ts }], { client_id: 'test-client' }),
    ],
    [
      'amr が無い',
      { user_id: 'u', authentication_method: 'otp', claims: { sub: 'u', role: 'authenticated' } },
    ],
  ])('%s → event をそのまま返す（クレームを変えない）', (_label, event) => {
    expect(callHook(event)).toEqual(event);
  });
});
