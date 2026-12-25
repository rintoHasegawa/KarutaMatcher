// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createAccessToken, createMockSupabaseClient, createSessionResult } from '@/test-utils/supabase-mock';

import { getLoginUser } from './login-user';

const USER = { id: 'user-1' };

/** 指定のトークンを Cookie に持ち，Supabase Auth がそのトークンを有効と答えるクライアント */
function clientWithToken(accessToken: string) {
  const client = createMockSupabaseClient();
  client.auth.getSession.mockResolvedValue(createSessionResult(accessToken));
  client.auth.getUser.mockResolvedValue({ data: { user: USER }, error: null });
  return client;
}

function callGetLoginUser(client: ReturnType<typeof createMockSupabaseClient>) {
  return getLoginUser(client as unknown as Parameters<typeof getLoginUser>[0]);
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('getLoginUser: AI クライアント（OAuth）のトークン', () => {
  test.each([
    ['文字列', 'client-1'],
    ['数値', 123],
    ['数値の 0', 0],
  ])('client_id が%sなら，有効なトークンでも null', async (_label, clientId) => {
    expect(await callGetLoginUser(clientWithToken(createAccessToken({ client_id: clientId })))).toBeNull();
  });

  test.each([
    ['無い', {}],
    ['null', { client_id: null }],
    ['空文字', { client_id: '' }],
  ])('client_id が%sなら，ログイン中の利用者を返す', async (_label, claims) => {
    expect(await callGetLoginUser(clientWithToken(createAccessToken(claims)))).toEqual(USER);
  });
});

describe('getLoginUser: 未ログイン・不正なトークン', () => {
  test('セッションが無ければ，Supabase Auth に問い合わせずに null', async () => {
    const client = clientWithToken(createAccessToken());
    client.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });

    expect(await callGetLoginUser(client)).toBeNull();
    expect(client.auth.getUser).not.toHaveBeenCalled();
  });

  test('getUser がエラーなら，利用者が入っていても null', async () => {
    const client = clientWithToken(createAccessToken());
    client.auth.getUser.mockResolvedValue({ data: { user: USER }, error: { message: 'invalid JWT' } });

    expect(await callGetLoginUser(client)).toBeNull();
  });

  test('getUser が利用者を返さなければ null', async () => {
    const client = clientWithToken(createAccessToken());
    client.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });

    expect(await callGetLoginUser(client)).toBeNull();
  });

  test.each(['not-a-jwt', 'a.b.c', ''])('JWT として解釈できないトークン "%s" は null', async (token) => {
    expect(await callGetLoginUser(clientWithToken(token))).toBeNull();
  });
});

test('getLoginUser は，クレームを読むのと同じトークンを getUser に検証させる', async () => {
  const token = createAccessToken({ sub: 'user-1' });
  const client = clientWithToken(token);

  await callGetLoginUser(client);

  expect(client.auth.getUser.mock.calls).toEqual([[token]]);
});
