// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// Supabase のサーバークライアントを差し替え、getUser の戻り値（ログイン状態）とトークンを制御する
const mockGetUser = vi.hoisted(() => vi.fn());
const mockGetSession = vi.hoisted(() => vi.fn());

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getSession: mockGetSession, getUser: mockGetUser },
  }),
}));

import { HELP_SECTIONS } from '@/constants/help';
import { createAccessToken, createSessionResult } from '@/test-utils/supabase-mock';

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
  mockGetSession.mockResolvedValue(createSessionResult());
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

// SPEC_02「認証不要な公開エンドポイント」・TECH_01「環境と公開範囲」「環境変数」（MCP サーバー．AI 連携 段階 2）
describe('proxy: MCP（AI 連携 段階 2）', () => {
  const METADATA_PATHS = [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/api/mcp',
  ];
  const CONSENT = '/oauth/consent';
  const DECISION = '/oauth/consent/decision';

  describe.each([
    ['有効', 'true'],
    ['無効', undefined],
  ])('MCP が%s', (_label, enabled) => {
    beforeEach(() => {
      vi.stubEnv('MCP_ENABLED', enabled as unknown as string);
      loggedOut();
    });

    test('未ログインでも /api/mcp はログインへ送らない（MCP サーバーがトークンで認証する）', async () => {
      expectPassThrough(await proxy(buildRequest('/api/mcp')));
    });

    test.each(METADATA_PATHS)('未ログインでも %s はログインへ送らない', async (path) => {
      expectPassThrough(await proxy(buildRequest(path)));
    });

    test('未ログインでも同意の決定（/oauth/consent/decision）はログインへ送らない', async () => {
      const res = await proxy(
        new NextRequest(new URL(DECISION, BASE), { method: 'POST', body: 'decision=approve' }),
      );
      expectPassThrough(res);
    });
  });

  describe('MCP が有効', () => {
    beforeEach(() => {
      vi.stubEnv('MCP_ENABLED', 'true');
    });

    test('未ログインの同意画面は authorization_id を含むクエリごと redirectTo に入れてログインへ送る', async () => {
      loggedOut();

      const res = await proxy(buildRequest(`${CONSENT}?authorization_id=abc_123`));

      expectRedirectToLogin(res, `${CONSENT}?authorization_id=abc_123`);
    });

    test('ログイン済みなら同意画面はそのまま通る', async () => {
      loggedIn();
      expectPassThrough(await proxy(buildRequest(`${CONSENT}?authorization_id=abc_123`)));
    });

    test('同意画面以外の保護パスの redirectTo には従来どおりクエリを含めない', async () => {
      loggedOut();
      const res = await proxy(buildRequest('/organizations?x=1'));
      expectRedirectToLogin(res, '/organizations');
    });

    test.each([
      '/.well-known/oauth-protected-resourcex',
      '/.well-known/other',
      '/oauth/consentx',
      '/oauth/other',
    ])('公開の対象は完全一致・配下だけのため %s は未ログインならログインへ送る', async (path) => {
      loggedOut();
      expectRedirectToLogin(await proxy(buildRequest(path)), path);
    });
  });

  describe('MCP が無効', () => {
    beforeEach(() => {
      vi.stubEnv('MCP_ENABLED', 'false');
    });

    test('未ログインでも同意画面はログインへ送らない（ページが 404 を返す）', async () => {
      loggedOut();
      expectPassThrough(await proxy(buildRequest(`${CONSENT}?authorization_id=abc_123`)));
    });
  });

  // TECH_01「AI 連携の管理画面（/ai-connections）」「環境変数」
  describe('AI 連携の管理画面（/ai-connections）', () => {
    const AI_CONNECTIONS = '/ai-connections';

    test('MCP が有効で未ログインなら redirectTo=/ai-connections を付けてログインへ送る', async () => {
      vi.stubEnv('MCP_ENABLED', 'true');
      loggedOut();
      expectRedirectToLogin(await proxy(buildRequest(AI_CONNECTIONS)), AI_CONNECTIONS);
    });

    test('MCP が有効でログイン済みならそのまま通る', async () => {
      vi.stubEnv('MCP_ENABLED', 'true');
      loggedIn();
      expectPassThrough(await proxy(buildRequest(AI_CONNECTIONS)));
    });

    test.each([undefined, 'false', ''])(
      'MCP_ENABLED が %j なら未ログインでもログインへ送らない（ページが 404 を返す）',
      async (value) => {
        vi.stubEnv('MCP_ENABLED', value as unknown as string);
        loggedOut();
        expectPassThrough(await proxy(buildRequest(AI_CONNECTIONS)));
      },
    );

    test.each(['/ai-connectionsx', '/ai-connections/other'])(
      'MCP が無効でも完全一致でない %s は未ログインならログインへ送る',
      async (path) => {
        vi.stubEnv('MCP_ENABLED', 'false');
        loggedOut();
        expectRedirectToLogin(await proxy(buildRequest(path)), path);
      },
    );

    test('staging の保護がかかる（資格情報なしは 401）', async () => {
      vi.stubEnv('MCP_ENABLED', 'true');
      vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', 'staging-password');
      vi.stubEnv('STAGING_BYPASS_SECRET', 'staging-bypass-secret');
      loggedOut();
      const res = await proxy(buildRequest(AI_CONNECTIONS));
      expect(res.status).toBe(401);
      expect(mockGetUser).not.toHaveBeenCalled();
    });
  });

  // SPEC_02「staging 環境のアクセス制限」: AI クライアントが直接呼ぶ 2 つの経路だけ，MCP が有効なときに外す
  describe('staging の保護と MCP の経路', () => {
    beforeEach(() => {
      vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', 'staging-password');
      vi.stubEnv('STAGING_BYPASS_SECRET', 'staging-bypass-secret');
      loggedOut();
    });

    test.each(['/api/mcp', ...METADATA_PATHS])(
      'MCP が有効なら資格情報なしの %s は Basic 認証を求めずに通る（ハンドラーが Bearer で認証する）',
      async (path) => {
        vi.stubEnv('MCP_ENABLED', 'true');
        const res = await proxy(buildRequest(path));
        expect(res.status).not.toBe(401);
        expect(res.headers.get('www-authenticate')).toBeNull();
        expect(res.headers.get('location')).toBeNull();
      },
    );

    test('MCP が有効なら Bearer トークン付きの /api/mcp も Basic 認証を求めない', async () => {
      vi.stubEnv('MCP_ENABLED', 'true');
      const res = await proxy(buildRequest('/api/mcp', { authorization: 'Bearer some-token' }));
      expect(res.status).not.toBe(401);
      expect(res.headers.get('www-authenticate')).toBeNull();
    });

    test.each([
      CONSENT,
      DECISION,
      '/ai-connections',
      '/api/mcpx',
      '/api/mcp/other',
      '/api/players',
      '/',
      '/help',
    ])('MCP が有効でも %s は資格情報なしなら 401（Basic）', async (path) => {
      vi.stubEnv('MCP_ENABLED', 'true');
      const res = await proxy(buildRequest(path));
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toContain('Basic realm="KarutaMatcher staging"');
      expect(mockGetUser).not.toHaveBeenCalled();
    });

    test.each(['/api/mcp', ...METADATA_PATHS, CONSENT, DECISION])(
      'MCP が無効なら %s は資格情報なしで 401（Basic）',
      async (path) => {
        vi.stubEnv('MCP_ENABLED', 'false');
        const res = await proxy(buildRequest(path));
        expect(res.status).toBe(401);
        expect(res.headers.get('www-authenticate')).toContain(
          'Basic realm="KarutaMatcher staging"',
        );
        expect(mockGetUser).not.toHaveBeenCalled();
      },
    );
  });
});

/**
 * Issue #274: 出欠の回答用ページ /a/<トークン> はログインせずに開ける．
 * 仕様（SPEC_01「アプリの出欠表」，SPEC_02「出欠の回答用 URL（ログインしない回答）」）:
 * トークンは base64url 43 文字．トークンの形でない /a/* は公開しない
 */
describe('proxy: 出欠の回答用ページ（Issue #274）', () => {
  const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';

  describe('未ログイン', () => {
    beforeEach(loggedOut);

    test('/a/<トークンの形> はリダイレクトされない', async () => {
      expectPassThrough(await proxy(buildRequest(`/a/${TOKEN}`)));
    });

    test('/a/<トークンの形> にクエリが付いていても閲覧できる', async () => {
      expectPassThrough(await proxy(buildRequest(`/a/${TOKEN}?from=line`)));
    });

    test.each([
      '/a',
      '/a/short',
      `/a/${TOKEN.slice(1)}`,
      `/a/${TOKEN}x`,
      `/a/${TOKEN}/edit`,
      `/ab/${TOKEN}`,
    ])('トークンの形でない %s はログイン画面へリダイレクトされる', async (path) => {
      const res = await proxy(buildRequest(path));
      expectRedirectToLogin(res, new URL(path, BASE).pathname);
    });

    // 末尾が / のパスはリダイレクト先にも末尾の / が付くため，ログイン画面へ送ることだけを確かめる
    test.each(['/a/', `/a/${TOKEN}/`])('末尾が / の %s もログイン画面へリダイレクトされる', async (path) => {
      const res = await proxy(buildRequest(path));
      expect(res.status).toBeGreaterThanOrEqual(300);
      expect(res.status).toBeLessThan(400);
      expect(new URL(res.headers.get('location')!).pathname.replace(/\/$/, '')).toBe('/login');
    });
  });

  describe('ログイン済み', () => {
    beforeEach(loggedIn);

    test('/a/<トークンの形> はそのまま通る（ログイン画面・かるた会一覧へ送らない）', async () => {
      expectPassThrough(await proxy(buildRequest(`/a/${TOKEN}`)));
    });
  });

  describe('staging の保護は回答用ページにもかかる', () => {
    beforeEach(() => {
      loggedOut();
      vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', 'staging-password');
      vi.stubEnv('STAGING_BYPASS_SECRET', 'staging-bypass-secret');
    });

    test('Basic 認証が無ければ 401', async () => {
      const res = await proxy(buildRequest(`/a/${TOKEN}`));
      expect(res.status).toBe(401);
    });
  });
});

/** AI 連携のトークンは Supabase Auth では有効だが，Cookie に入れてもアプリのログインとは扱わない（SPEC_02） */
describe('proxy: AI クライアント（OAuth）のトークンを Cookie に入れたとき', () => {
  beforeEach(() => {
    loggedIn();
    mockGetSession.mockResolvedValue(createSessionResult(createAccessToken({ client_id: 'x' })));
  });

  test.each(['/organizations', '/o/org-1/players'])('%s はログイン画面へリダイレクトされる', async (path) => {
    expectRedirectToLogin(await proxy(buildRequest(path)), path);
  });

  test('/login はログイン済みとして扱わず，そのまま表示する', async () => {
    expectPassThrough(await proxy(buildRequest('/login')));
  });
});
