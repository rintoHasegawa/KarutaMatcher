// @vitest-environment node
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createAccessToken, createMockSupabaseClient, createSessionResult } from '@/test-utils/supabase-mock';

import { getLoginState, getLoginUser } from './login-user';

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

function callGetLoginState(client: ReturnType<typeof createMockSupabaseClient>) {
  return getLoginState(client as unknown as Parameters<typeof getLoginState>[0]);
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

describe('getLoginState: 未ログインと，確かめられないことの区別', () => {
  const NO_SESSION = { session: null };
  const OFFLINE = new AuthRetryableFetchError('fetch failed', 0);

  /** getSession（期限切れの更新を含む）と getUser（トークンの確認）の結果を決めたクライアント */
  function clientWith({ session, user }: { session?: unknown; user?: unknown }) {
    const client = clientWithToken(createAccessToken());
    if (session) client.auth.getSession.mockResolvedValue(session);
    if (user) client.auth.getUser.mockResolvedValue(user);
    return client;
  }

  test('有効なログインなら，利用者を付けて signed-in', async () => {
    expect(await callGetLoginState(clientWith({}))).toEqual({ status: 'signed-in', user: USER });
  });

  test.each([
    ['期限切れの更新でつながらない', { session: { data: NO_SESSION, error: OFFLINE } }],
    ['トークンの確認でつながらない', { user: { data: { user: null }, error: OFFLINE } }],
    [
      '認証サーバーが 503 を返す',
      { user: { data: { user: null }, error: new AuthRetryableFetchError('unavailable', 503) } },
    ],
  ])('%sなら unavailable（getLoginUser は null）', async (_label, results) => {
    expect(await callGetLoginState(clientWith(results))).toEqual({ status: 'unavailable' });
    expect(await callGetLoginUser(clientWith(results))).toBeNull();
  });

  test.each([
    ['セッションが無い', { session: { data: NO_SESSION, error: null } }],
    [
      '更新用のトークンが無効',
      { session: { data: NO_SESSION, error: new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found') } },
    ],
    ['トークンが無効', { user: { data: { user: null }, error: new AuthApiError('invalid JWT', 403, 'bad_jwt') } }],
    ['ログアウト済み', { user: { data: { user: null }, error: new AuthSessionMissingError() } }],
  ])('%sなら signed-out（getLoginUser は null）', async (_label, results) => {
    expect(await callGetLoginState(clientWith(results))).toEqual({ status: 'signed-out' });
    expect(await callGetLoginUser(clientWith(results))).toBeNull();
  });

  test('AI クライアントのトークンは，有効でも signed-out', async () => {
    const client = clientWithToken(createAccessToken({ client_id: 'client-1' }));

    expect(await callGetLoginState(client)).toEqual({ status: 'signed-out' });
  });

  test('解釈できないトークンは signed-out', async () => {
    expect(await callGetLoginState(clientWithToken('not-a-jwt'))).toEqual({ status: 'signed-out' });
  });
});

// エラーの種類はライブラリが決めるので，本物のクライアントでも確かめる
describe('getLoginState: 本物の Supabase クライアント', () => {
  /** Cookie のトークンの期限（秒）と，認証サーバーの応答を決めたクライアント */
  function realClient(expiresIn: number, respond: () => Promise<Response>) {
    const expires_at = Math.floor(Date.now() / 1000) + expiresIn;
    const session = {
      access_token: createAccessToken({ sub: 'user-1', exp: expires_at }),
      refresh_token: 'refresh',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at,
      user: USER,
    };
    const store = new Map([['session', JSON.stringify(session)]]);
    return createClient('http://supabase.test', 'test-key', {
      auth: {
        storageKey: 'session',
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storage: {
          getItem: (key) => store.get(key) ?? null,
          setItem: (key, value) => void store.set(key, value),
          removeItem: (key) => void store.delete(key),
        },
      },
      global: { fetch: respond },
    }) as unknown as Parameters<typeof getLoginState>[0];
  }

  /** 更新の再試行の待ち時間を飛ばして結果を得る */
  async function settle<T>(promise: Promise<T>): Promise<T> {
    await vi.advanceTimersByTimeAsync(120_000);
    return promise;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const offline = async () => {
    throw new TypeError('fetch failed');
  };
  const rejected = async () => Response.json({ code: 400, msg: 'Invalid Refresh Token' }, { status: 400 });
  const down = async () => new Response('<html>Bad Gateway</html>', { status: 502 });

  test.each([
    ['期限内のトークンの確認で圏外', 3600, offline, 'unavailable'],
    ['期限内のトークンの確認で 502', 3600, down, 'unavailable'],
    ['期限切れの更新で圏外', -60, offline, 'unavailable'],
    ['期限切れの更新で 502', -60, down, 'unavailable'],
    ['期限切れの更新を拒否される', -60, rejected, 'signed-out'],
  ])('%s（期限まで %d 秒）', async (_label, expiresIn, respond, expected) => {
    expect((await settle(getLoginState(realClient(expiresIn, respond)))).status).toBe(expected);
  });
});
