import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// Supabase のサーバークライアントを差し替え、getUser の戻り値（ログイン状態）を制御する
const mockGetUser = vi.hoisted(() => vi.fn());

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: mockGetUser } }),
}));

import { HELP_SECTIONS } from '@/constants/help';

import { proxy } from './proxy';

const BASE = 'http://localhost:3000';

function buildRequest(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(path, BASE), { headers });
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
  // staging 保護の環境変数は既定で未設定（本番・ローカル相当）に揃える
  vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', undefined as unknown as string);
  vi.stubEnv('STAGING_BYPASS_SECRET', undefined as unknown as string);
});

afterEach(() => {
  vi.unstubAllEnvs();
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

  test.each(['/help', '/llms.txt'])(
    '使い方ガイドの公開パス %s はリダイレクトされない（Issue #189）',
    async (path) => {
      expectPassThrough(await proxy(buildRequest(path)));
    },
  );

  test.each(['/help?q=1', '/llms.txt?v=1'])(
    '%s のようにクエリが付いていても閲覧できる',
    async (path) => {
      expectPassThrough(await proxy(buildRequest(path)));
    },
  );

  test.each([
    '/help/xxx',
    '/help/a/b',
    '/helpx',
    '/llms.txt/xxx',
    '/llms.txtx',
    '/llms',
    '/llms-full.txt',
  ])(
    '使い方ガイドの公開パスは完全一致のため %s はログイン画面へリダイレクトされる',
    async (path) => {
      const res = await proxy(buildRequest(path));
      expectRedirectToLogin(res, new URL(path, BASE).pathname);
    },
  );

  // Issue #195: 実在する節のページ（/help/<slug>）だけを公開する
  test.each(HELP_SECTIONS.map((s) => `/help/${s.slug}`))(
    '使い方ガイドの節のページ %s はリダイレクトされない（Issue #195）',
    async (path) => {
      expectPassThrough(await proxy(buildRequest(path)));
    },
  );

  test('節のページにクエリが付いていても閲覧できる', async () => {
    expectPassThrough(await proxy(buildRequest('/help/faq?from=toc')));
  });

  test.each(['/help/nope', '/help/faq/x', '/help/FAQ', '/help/getting-started/extra', '/helpfaq'])(
    '存在しない節のパス %s はログイン画面へリダイレクトされる（Issue #195）',
    async (path) => {
      const res = await proxy(buildRequest(path));
      expectRedirectToLogin(res, new URL(path, BASE).pathname);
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

  test.each(['/help', '/llms.txt'])('%s はリダイレクトされず閲覧できる', async (path) => {
    expectPassThrough(await proxy(buildRequest(path)));
  });

  test.each(HELP_SECTIONS.map((s) => `/help/${s.slug}`))(
    '節のページ %s はリダイレクトされず閲覧できる',
    async (path) => {
      expectPassThrough(await proxy(buildRequest(path)));
    },
  );

  test('存在しない節のパスも proxy はそのまま通す（404 はページ側が返す）', async () => {
    expectPassThrough(await proxy(buildRequest('/help/nope')));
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

// SPEC_02「staging 環境のアクセス制限」
describe('proxy: staging の保護', () => {
  const PASSWORD = 'staging-password';
  const BYPASS = 'staging-bypass-secret';

  function basic(password: string): string {
    return `Basic ${Buffer.from(`anyone:${password}`, 'utf8').toString('base64')}`;
  }

  function expectStagingUnauthorized(res: Response) {
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('Basic realm="KarutaMatcher staging"');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('location')).toBeNull();
  }

  beforeEach(() => {
    loggedIn();
  });

  const ALL_PATHS = [
    '/',
    '/login',
    '/signup',
    '/auth/callback',
    '/privacy',
    '/organizations',
    '/api/health',
    '/api/players',
  ];

  describe.each([
    ['両方設定', PASSWORD, BYPASS],
    ['パスワードだけ設定', PASSWORD, ''],
    ['通り抜けだけ設定', '', BYPASS],
  ])('保護が有効（%s）', (_label, password, bypass) => {
    beforeEach(() => {
      vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', password);
      vi.stubEnv('STAGING_BYPASS_SECRET', bypass);
    });

    test.each(ALL_PATHS)('未認証なら %s は 401 を返し Supabase に問い合わせない', async (path) => {
      const res = await proxy(buildRequest(path));

      expectStagingUnauthorized(res);
      expect(mockGetUser).not.toHaveBeenCalled();
    });

    test('誤った資格情報なら 401 を返し Supabase に問い合わせない', async () => {
      const res = await proxy(
        buildRequest('/api/health', {
          'x-staging-bypass': 'wrong',
          authorization: basic('wrong'),
        }),
      );

      expectStagingUnauthorized(res);
      expect(mockGetUser).not.toHaveBeenCalled();
    });
  });

  describe('保護が有効（両方設定）で認証済み', () => {
    beforeEach(() => {
      vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', PASSWORD);
      vi.stubEnv('STAGING_BYPASS_SECRET', BYPASS);
    });

    test('正しい Basic 認証なら従来のログイン判定に進む（ログイン済みは保護パスを通る）', async () => {
      const res = await proxy(buildRequest('/organizations', { authorization: basic(PASSWORD) }));

      expectPassThrough(res);
      expect(mockGetUser).toHaveBeenCalled();
    });

    test('正しい通り抜けヘッダーなら /api/health に到達できる', async () => {
      const res = await proxy(buildRequest('/api/health', { 'x-staging-bypass': BYPASS }));

      expectPassThrough(res);
    });

    test('正しい Basic 認証なら /auth/callback（Google ログインの戻り）を通る', async () => {
      loggedOut();
      const res = await proxy(buildRequest('/auth/callback', { authorization: basic(PASSWORD) }));

      expectPassThrough(res);
    });

    test('通過後も未ログインの保護パスはログイン画面へリダイレクトされる', async () => {
      loggedOut();
      const res = await proxy(buildRequest('/organizations', { authorization: basic(PASSWORD) }));

      expectRedirectToLogin(res, '/organizations');
    });

    test('通過後もログイン済みの /login はかるた会一覧へリダイレクトされる', async () => {
      const res = await proxy(buildRequest('/login', { 'x-staging-bypass': BYPASS }));

      expect(new URL(res.headers.get('location')!).pathname).toBe('/organizations');
    });
  });

  describe('保護が無効', () => {
    test.each([
      ['どちらも未設定', undefined, undefined],
      ['どちらも空文字', '', ''],
    ])('%s なら資格情報なしでも 401 にならず従来どおり処理される', async (_l, pw, bp) => {
      vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', pw as unknown as string);
      vi.stubEnv('STAGING_BYPASS_SECRET', bp as unknown as string);

      const res = await proxy(buildRequest('/organizations'));

      expectPassThrough(res);
      expect(mockGetUser).toHaveBeenCalled();
    });
  });
});
