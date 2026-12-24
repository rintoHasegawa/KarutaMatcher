/**
 * AI 連携（MCP）の書き込みの統合テスト用ヘルパー（ローカル Supabase の実 DB・Auth を叩く）。
 *
 * mcp_write_permissions.test.ts / mcp_record_match_results.test.ts / mcp_players.test.ts から使う。
 * 対象のマイグレーション: 20261224052204_mcp_write_tools.sql
 */
import { createHash, randomBytes } from 'node:crypto';

import { type SupabaseClient, createClient } from '@supabase/supabase-js';
import { expect } from 'vitest';

import {
  ANON_KEY,
  SUPABASE_URL,
  admin,
  cleanupOrgs,
  createTestUser,
  deleteUsers,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import { AUTH_URL, type OAuthTokens, obtainOAuthToken } from './oauth-test-helpers';

/** ユーザー・連携の作成と後始末を含む処理の制限時間 */
export const SETUP_TIMEOUT_MS = 30_000;

/** obtainOAuthToken が登録するクライアントの戻り先（同じクライアントでつなぎ直すときに使う） */
const REDIRECT_URI = 'http://127.0.0.1:9/oauth-test-callback';

/** 作ったかるた会・ユーザー・連携を控えておき，afterAll でまとめて消す */
export class Fixtures {
  readonly orgIds: string[] = [];
  readonly userIds: string[] = [];
  readonly clientIds: string[] = [];

  async user(label: string): Promise<TestUser> {
    const user = await createTestUser(`mcp-write-${label}`);
    this.userIds.push(user.id);
    return user;
  }

  /** AI クライアントを 1 つつなぐ（書き込みの許可は OFF のまま） */
  connect(user: TestUser): Promise<OAuthTokens> {
    return obtainOAuthToken(user, this.clientIds);
  }

  /** AI クライアントを 1 つつなぎ，書き込みを許可する */
  async connectWritable(user: TestUser): Promise<OAuthTokens> {
    const tokens = await this.connect(user);
    expect((await setPermission(user, tokens.clientId, true)).error).toBeNull();
    return tokens;
  }

  async cleanup(): Promise<void> {
    for (const id of this.clientIds) await admin.auth.admin.oauth.deleteClient(id);
    // players・matches の updated_by が利用者を参照するため，会を先に消す
    await cleanupOrgs(this.orgIds);
    await deleteUsers(this.userIds);
  }
}

/** OAuth のアクセストークンを載せたクライアント（AI クライアントが REST API を直接呼ぶ相当） */
export function oauthClient(
  accessToken: string,
  headers: Record<string, string> = {},
): SupabaseClient {
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}`, ...headers } },
  });
}

/** 「AI 連携」画面のスイッチ相当（通常のログインで許可を ON・OFF する） */
export function setPermission(user: TestUser, clientId: string, allowed: boolean) {
  return userClient(user).rpc('set_mcp_write_permission', {
    p_client_id: clientId,
    p_allowed: allowed,
  });
}

export async function listPermissions(user: TestUser): Promise<string[]> {
  const { data, error } = await userClient(user).rpc('list_mcp_write_permissions');
  expect(error).toBeNull();
  return data as string[];
}

/** 「AI 連携」画面の連携の解除と同じ API（許可の行を消す後始末はしない） */
export async function revokeGrant(user: TestUser, clientId: string): Promise<void> {
  const res = await fetch(`${AUTH_URL}/user/oauth/grants?client_id=${clientId}`, {
    method: 'DELETE',
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${user.token}` },
  });
  expect(res.ok).toBe(true);
}

async function requestToken(params: Record<string, string>): Promise<{
  access_token: string;
  refresh_token: string;
}> {
  const res = await fetch(`${AUTH_URL}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  expect(res.status).toBe(200);
  return res.json();
}

/** 解除した連携を，同じクライアント（client_id）でつなぎ直す（もう一度同意する） */
export async function reconnect(user: TestUser, clientId: string): Promise<OAuthTokens> {
  const verifier = randomBytes(32).toString('base64url');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    scope: 'openid email',
  });
  const authorize = await fetch(`${AUTH_URL}/oauth/authorize?${params}`, { redirect: 'manual' });
  expect(authorize.status).toBe(302);
  const location = new URL(authorize.headers.get('location')!);
  const url = `${AUTH_URL}/oauth/authorizations/${location.searchParams.get('authorization_id')}`;
  const headers = {
    apikey: ANON_KEY,
    Authorization: `Bearer ${user.token}`,
    'Content-Type': 'application/json',
  };
  expect((await fetch(url, { headers })).status).toBe(200);
  const consent = await fetch(`${url}/consent`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'approve' }),
  });
  expect(consent.status).toBe(200);
  const { redirect_url: redirectUrl } = (await consent.json()) as { redirect_url: string };
  const body = await requestToken({
    grant_type: 'authorization_code',
    code: new URL(redirectUrl).searchParams.get('code')!,
    redirect_uri: REDIRECT_URI,
    client_id: clientId,
    code_verifier: verifier,
  });
  return { clientId, accessToken: body.access_token, refreshToken: body.refresh_token };
}

/** リフレッシュトークンで新しいトークンを得る */
export async function refreshTokens(tokens: OAuthTokens): Promise<OAuthTokens> {
  const body = await requestToken({
    grant_type: 'refresh_token',
    refresh_token: tokens.refreshToken,
    client_id: tokens.clientId,
  });
  return {
    clientId: tokens.clientId,
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
  };
}

/** service role で選手を 1 人作る */
export async function insertPlayer(
  orgId: string,
  values: { name: string } & Record<string, unknown>,
): Promise<string> {
  const { data, error } = await admin
    .from('players')
    .insert({ org_id: orgId, ...values })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

/** service role で対戦を作り，ID を渡した順に返す */
export async function insertMatches(rows: Record<string, unknown>[]): Promise<string[]> {
  const withIds = rows.map((r) => ({ id: crypto.randomUUID(), ...r }));
  const { error } = await admin.from('matches').insert(withIds);
  expect(error).toBeNull();
  return withIds.map((r) => r.id);
}
