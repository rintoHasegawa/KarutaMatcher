// @vitest-environment node
/* eslint-disable no-restricted-syntax -- ログインの確認ではなく，Supabase Auth の応答のモックを用意するため */
import { createServerClient } from '@supabase/ssr';
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { STAGING_BYPASS_HEADER } from '@/constants/staging';
import { makeRequest } from '@/test-utils/request';
import {
  createAccessToken,
  createMockSupabaseClient,
  createSessionResult,
} from '@/test-utils/supabase-mock';

import { config, proxy } from './proxy';

vi.mock('@supabase/ssr', () => ({ createServerClient: vi.fn() }));

const ORIGIN = 'https://personal.example';
const REFRESHED = {
  name: 'sb-session',
  value: 'refreshed',
  options: { path: '/', httpOnly: true },
};

type Login = 'signed-in' | 'signed-out' | 'unavailable' | 'ai-client';

/** ログインの状態を決める．refreshes は，期限切れのセッションを更新して Cookie を書き直すとき */
function setLogin(login: Login, { refreshes = false } = {}) {
  const client = createMockSupabaseClient();
  vi.mocked(createServerClient).mockImplementation(((
    _url: string,
    _key: string,
    options: never,
  ) => {
    const { cookies } = options as { cookies: { setAll: (cookies: unknown[]) => void } };
    client.auth.getSession.mockImplementation(async () => {
      if (refreshes) cookies.setAll([REFRESHED]);
      if (login === 'signed-out') return { data: { session: null }, error: null };
      return createSessionResult(
        createAccessToken(login === 'ai-client' ? { client_id: 'ai' } : {}),
      );
    });
    return client;
  }) as never);
  client.auth.getUser.mockResolvedValue(
    login === 'unavailable'
      ? { data: { user: null }, error: new AuthRetryableFetchError('fetch failed', 0) }
      : { data: { user: { id: 'user-1' } }, error: null },
  );
}

const open = (path: string, headers?: HeadersInit): NextRequest =>
  makeRequest(`${ORIGIN}${path}`, { headers });
const passes = (response: Response) => response.headers.get('x-middleware-next') === '1';

beforeEach(() => {
  vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', '');
  vi.stubEnv('STAGING_BYPASS_SECRET', '');
  setLogin('signed-out');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('proxy: ログインの状態と転送', () => {
  test.each(['/', '/history?x=1', '/opponents/abc', '/unknown', '/opponents/%E0%A4%A'])(
    '未ログインで %s を開くと，クエリの無いログイン画面へ送る',
    async (path) => {
      const response = await proxy(open(path));
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(`${ORIGIN}/login`);
    },
  );

  test.each(['/login', '/login?error=auth', '/auth/callback?code=x', '/privacy', '/api/records'])(
    '未ログインでも %s は開ける',
    async (path) => {
      expect(passes(await proxy(open(path)))).toBe(true);
    },
  );

  test('AI クライアントのトークンは未ログインとして扱う', async () => {
    setLogin('ai-client');
    expect((await proxy(open('/'))).headers.get('location')).toBe(`${ORIGIN}/login`);
  });

  test('ログイン済みなら画面を開け，ログイン画面からは成績へ送る', async () => {
    setLogin('signed-in');
    expect(passes(await proxy(open('/history')))).toBe(true);
    expect((await proxy(open('/login?error=auth'))).headers.get('location')).toBe(`${ORIGIN}/`);
  });

  test.each(['/', '/login', '/history', '/api/records'])(
    '認証サーバーにつながらないときは，%s をログイン画面へ送らない',
    async (path) => {
      setLogin('unavailable');
      expect(passes(await proxy(open(path)))).toBe(true);
    },
  );

  test.each<Login>(['signed-in', 'signed-out', 'unavailable', 'ai-client'])(
    '転送が繰り返されない（%s）',
    async (login) => {
      setLogin(login);
      for (const path of ['/', '/login', '/privacy', '/unknown']) {
        const location = (await proxy(open(path))).headers.get('location');
        if (location) expect(passes(await proxy(makeRequest(location)))).toBe(true);
      }
    },
  );

  test.each<[string, Login]>([
    ['/?redirectTo=https://evil.example', 'signed-out'],
    ['/login?next=//evil.example&redirectTo=https://evil.example', 'signed-in'],
    ['//evil.example', 'signed-out'],
    ['//evil.example/%2F..', 'signed-out'],
  ])('%s でも外部へ送らない（%s）', async (path, login) => {
    setLogin(login);
    const location = (await proxy(open(path))).headers.get('location');
    expect([`${ORIGIN}/`, `${ORIGIN}/login`]).toContain(location);
  });

  test('ログイン済みで壊れた URL を開くと，500 にせず「見つかりません」を出す', async () => {
    setLogin('signed-in');
    const response = await proxy(open('/opponents/%E0%A4%A'));
    expect(response.headers.get('x-middleware-rewrite')).toBe(`${ORIGIN}/_not-found`);
  });
});

describe('proxy: 更新したセッションの Cookie', () => {
  test.each<[string, string, Login]>([
    ['そのまま開くとき', '/', 'signed-in'],
    ['ログイン画面へ送るとき', '/', 'signed-out'],
    ['成績へ送るとき', '/login', 'signed-in'],
    ['見つからない画面を出すとき', '/%', 'signed-in'],
    ['認証サーバーにつながらないとき', '/', 'unavailable'],
  ])('%sも落とさない', async (_label, path, login) => {
    setLogin(login, { refreshes: true });
    const response = await proxy(open(path));
    expect(response.cookies.get(REFRESHED.name)).toMatchObject({
      value: REFRESHED.value,
      httpOnly: true,
      path: '/',
    });
  });

  test('更新した Cookie を，同じリクエストの画面の描画にも渡す', async () => {
    setLogin('signed-in', { refreshes: true });
    const response = await proxy(open('/', { cookie: `${REFRESHED.name}=old` }));
    expect(response.headers.get('x-middleware-request-cookie')).toContain(REFRESHED.value);
  });
});

describe('proxy: staging の保護', () => {
  const basic = (password: string) => ({ authorization: `Basic ${btoa(`user:${password}`)}` });

  beforeEach(() => {
    vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', 'staging-pass');
    vi.stubEnv('STAGING_BYPASS_SECRET', 'bypass');
    vi.mocked(createServerClient).mockClear();
  });

  test.each(['/', '/login', '/privacy', '/api/records', '/auth/callback'])(
    'パスワードが無ければ，%s も 401（認証サーバーに問い合わせない）',
    async (path) => {
      const response = await proxy(open(path));
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toMatch(/^Basic /);
      expect(createServerClient).not.toHaveBeenCalled();
    },
  );

  test('違うパスワードは 401', async () => {
    expect((await proxy(open('/login', basic('wrong')))).status).toBe(401);
  });

  test.each([
    ['正しいパスワード', basic('staging-pass')],
    ['通り抜けのヘッダー', { [STAGING_BYPASS_HEADER]: 'bypass' }],
  ])('%sなら通るが，ログインは別に要る', async (_label, headers) => {
    expect(passes(await proxy(open('/login', headers)))).toBe(true);
    expect((await proxy(open('/', headers))).headers.get('location')).toBe(`${ORIGIN}/login`);
  });
});

describe('proxy を通すパス', () => {
  const matches = (path: string) =>
    config.matcher.some((matcher) => new RegExp(`^${matcher}$`).test(path));

  test.each([
    '/',
    '/history',
    '/opponents/abc',
    '/settings',
    '/login',
    '/privacy',
    '/api/records',
    '/auth/callback',
  ])('%s は通す', (path) => {
    expect(matches(path)).toBe(true);
  });

  test.each(['/_next/static/chunks/a.js', '/icon-192.png', '/manifest.webmanifest'])(
    '%s は通さない（未ログインでも読める）',
    (path) => {
      expect(matches(path)).toBe(false);
    },
  );
});
