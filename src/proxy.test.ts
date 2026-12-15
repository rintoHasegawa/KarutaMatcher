import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

// Supabase のサーバークライアントを差し替え、getUser の戻り値（ログイン状態）を制御する
const mockGetUser = vi.hoisted(() => vi.fn());

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: mockGetUser } }),
}));

import { proxy } from './proxy';

const BASE = 'http://localhost:3000';

function buildRequest(path: string): NextRequest {
  return new NextRequest(new URL(path, BASE));
}

function loggedOut() {
  mockGetUser.mockResolvedValue({ data: { user: null } });
}

function loggedIn() {
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
}

/** リダイレクトでなく、そのまま通したか */
function expectPassThrough(res: Response) {
  expect(res.headers.get('location')).toBeNull();
  expect(res.status).toBe(200);
}

function expectRedirectToLogin(res: Response, originalPath: string) {
  expect(res.status).toBeGreaterThanOrEqual(300);
  expect(res.status).toBeLessThan(400);
  const location = new URL(res.headers.get('location')!);
  expect(location.pathname).toBe('/login');
  expect(location.searchParams.get('redirectTo')).toBe(originalPath);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('proxy: 未ログイン', () => {
  beforeEach(loggedOut);

  test.each(['/', '/login', '/signup', '/auth/callback'])(
    '既存の公開パス %s はリダイレクトされない',
    async (path) => {
      expectPassThrough(await proxy(buildRequest(path)));
    },
  );

  test('/privacy はリダイレクトされず閲覧できる', async () => {
    expectPassThrough(await proxy(buildRequest('/privacy')));
  });

  test('/privacy にクエリが付いていても閲覧できる', async () => {
    expectPassThrough(await proxy(buildRequest('/privacy?from=oauth')));
  });

  test.each(['/privacy/xxx', '/privacyx', '/privacy/a/b'])(
    '公開パスは完全一致のため %s はログイン画面へリダイレクトされる',
    async (path) => {
      expectRedirectToLogin(await proxy(buildRequest(path)), path);
    },
  );

  test('保護されたパス（/organizations）はログイン画面へリダイレクトされる', async () => {
    expectRedirectToLogin(await proxy(buildRequest('/organizations')), '/organizations');
  });

  test('API ルートはリダイレクトされない（各ハンドラーで認証する）', async () => {
    expectPassThrough(await proxy(buildRequest('/api/players')));
  });
});

describe('proxy: ログイン済み', () => {
  beforeEach(loggedIn);

  test('/privacy はリダイレクトされず閲覧できる', async () => {
    expectPassThrough(await proxy(buildRequest('/privacy')));
  });

  test('/login はかるた会一覧（/organizations）へリダイレクトされる', async () => {
    const res = await proxy(buildRequest('/login'));
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe('/organizations');
  });

  test('保護されたパスはそのまま通る', async () => {
    expectPassThrough(await proxy(buildRequest('/organizations')));
  });
});
