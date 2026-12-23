// @vitest-environment node
import { describe, test, expect, vi, afterEach } from 'vitest';

// session.mjs の検証用．ブラウザ起動を偽物に差し替え，渡されたコンテキストの設定を記録する
// （guard.mjs はこれらを使わないため，guard の検証には影響しない）
const playwright = vi.hoisted(() => ({ contexts: [], extraHeaders: [] }));

// session.mjs はランナーを介さないと読み込み時に Supabase（実行用のかるた会の用意）へ問い合わせるため，
// Supabase のクライアントもネットワークに出ない偽物に差し替える（実 staging には接続しない）
vi.mock('@supabase/supabase-js', () => {
  const rows = {
    organizations: [{ id: 'fake-fixture-org', grade_template_id: 'fake-template' }],
    grade_options: [],
    players: [],
  };
  const builder = (table) => {
    const result = { data: rows[table] ?? [], error: null };
    const chain = new Proxy(
      {},
      {
        get: (_target, prop) =>
          prop === 'then'
            ? (resolve, reject) => Promise.resolve(result).then(resolve, reject)
            : () => chain,
      },
    );
    return chain;
  };
  return { createClient: () => ({ from: builder }) };
});
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({}) }));
vi.mock('playwright', () => ({
  chromium: {
    launch: async () => ({
      newContext: async (options) => {
        playwright.contexts.push(options);
        return {
          setExtraHTTPHeaders: async (headers) => {
            playwright.extraHeaders.push(headers);
          },
          addCookies: async () => {},
          newPage: async () => ({ on: () => {} }),
        };
      },
      close: async () => {},
    }),
  },
}));

// 接続先ガードの判定のみを検証する（実際の接続は一切行わない）。
// VERIFY_ENV はモジュール読み込み時に確定するため、環境ごとに読み直す。
async function loadGuard(verifyEnv) {
  vi.resetModules();
  vi.stubEnv('VERIFY_ENV', verifyEnv);
  return import('./guard.mjs');
}

const PROD_APP = 'https://karuta-matcher.netlify.app';
/** Netlify へ移す前の本番（移行後も拒否リストに残る） */
const OLD_PROD_APP = 'https://karuta-matcher.vercel.app';
const PROD_SUPABASE = 'https://fbgoamakfiijmcjhozzu.supabase.co';
const STAGING_APP = 'https://staging--karuta-matcher.netlify.app';
/** Netlify へ移す前の staging（Vercel の main ブランチデプロイ） */
const OLD_STAGING_APP = 'https://karuta-matcher-git-main-rintohasegawas-projects.vercel.app';
/** 手元の netlify deploy で作られる下書きデプロイ */
const DRAFT_APP = 'https://6760a1b2c3d4e5f6a7b8c9d0--karuta-matcher.netlify.app';
const SECRET = 'guard-test-secret-value';
const STAGING_SUPABASE = 'https://iyqxjjopmjjnbgpsuiby.supabase.co';

afterEach(() => {
  vi.unstubAllEnvs();
  playwright.contexts.length = 0;
  playwright.extraHeaders.length = 0;
});

describe('assertAllowed: 本番への接続は VERIFY_ENV に関わらず拒否される', () => {
  test.each([
    ['local', PROD_APP, 'app'],
    ['local', OLD_PROD_APP, 'app'],
    ['local', PROD_SUPABASE, 'supabase'],
    ['staging', PROD_APP, 'app'],
    ['staging', OLD_PROD_APP, 'app'],
    ['staging', PROD_SUPABASE, 'supabase'],
  ])('VERIFY_ENV=%s で %s（%s）は例外', async (env, url, kind) => {
    const { assertAllowed } = await loadGuard(env);

    expect(() => assertAllowed(url, kind)).toThrow(/本番環境への接続は禁止/);
  });

  test('本番ホストは種別を偽っても拒否される（app として渡した Supabase 本番）', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(PROD_SUPABASE, 'app')).toThrow(/本番環境への接続は禁止/);
  });

  test('本番アプリのホストは supabase として渡しても拒否される', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(PROD_APP, 'supabase')).toThrow(/本番環境への接続は禁止/);
  });

  test('本番はパス・ポート・プロトコルを変えても拒否される', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(`${PROD_APP}/api/health`, 'app')).toThrow(/本番環境への接続は禁止/);
    expect(() => assertAllowed('http://karuta-matcher.netlify.app:8080/', 'app')).toThrow(
      /本番環境への接続は禁止/,
    );
    expect(() => assertAllowed('HTTPS://KARUTA-MATCHER.NETLIFY.APP', 'app')).toThrow(
      /本番環境への接続は禁止/,
    );
  });
});

describe('assertAllowed: VERIFY_ENV=local', () => {
  test('localhost / 127.0.0.1 は許可される', async () => {
    const { assertAllowed } = await loadGuard('local');

    expect(() => assertAllowed('http://localhost:3000', 'app')).not.toThrow();
    expect(() => assertAllowed('http://127.0.0.1:54321', 'supabase')).not.toThrow();
  });

  test('staging のホストは許可されない', async () => {
    const { assertAllowed } = await loadGuard('local');

    expect(() => assertAllowed(STAGING_APP, 'app')).toThrow(/VERIFY_ENV=local/);
    expect(() => assertAllowed(STAGING_SUPABASE, 'supabase')).toThrow(/VERIFY_ENV=local/);
  });

  test('Netlify の URL（下書きデプロイ含む）は許可されない', async () => {
    const { assertAllowed } = await loadGuard('local');

    expect(() => assertAllowed(DRAFT_APP, 'app')).toThrow(/VERIFY_ENV=local/);
    expect(() => assertAllowed(OLD_STAGING_APP, 'app')).toThrow(/VERIFY_ENV=local/);
  });
});

describe('assertAllowed: VERIFY_ENV=staging', () => {
  test('staging のアプリ・Supabase は許可される', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(STAGING_APP, 'app')).not.toThrow();
    expect(() => assertAllowed(STAGING_SUPABASE, 'supabase')).not.toThrow();
  });

  test('localhost は許可されない', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed('http://localhost:3000', 'app')).toThrow(/VERIFY_ENV=staging/);
    expect(() => assertAllowed('http://127.0.0.1:54321', 'supabase')).toThrow(/VERIFY_ENV=staging/);
  });

  test('staging のアプリはパス付きでも許可される', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(`${STAGING_APP}/api/health`, 'app')).not.toThrow();
  });

  test('下書きデプロイ（<ID>--karuta-matcher.netlify.app）は許可されない', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(DRAFT_APP, 'app')).toThrow(/VERIFY_ENV=staging/);
  });

  test('移行前の Vercel の staging URL は許可されない', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(OLD_STAGING_APP, 'app')).toThrow(/VERIFY_ENV=staging/);
  });

  test('staging のアプリを supabase として渡すと許可されない（種別ごとの許可リスト）', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(STAGING_APP, 'supabase')).toThrow(/許可されていない接続先/);
    expect(() => assertAllowed(STAGING_SUPABASE, 'app')).toThrow(/許可されていない接続先/);
  });

  test('拒否時のメッセージに許可先として staging--karuta-matcher.netlify.app を示す', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(DRAFT_APP, 'app')).toThrow(/staging--karuta-matcher\.netlify\.app/);
  });
});

describe('assertAllowed: 不正な入力', () => {
  test('URL が未設定なら例外（読み込むべき env ファイル名を示す）', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(undefined, 'app')).toThrow(/\.env\.verify\.staging/);
    expect(() => assertAllowed('', 'supabase')).toThrow(/設定されていません/);
  });

  test('URL として解釈できない値は例外', async () => {
    const { assertAllowed } = await loadGuard('local');

    expect(() => assertAllowed('not-a-url', 'app')).toThrow(/不正です/);
  });

  test('未知の接続先種別は例外（許可リストが無いまま素通ししない）', async () => {
    const { assertAllowed } = await loadGuard('local');

    expect(() => assertAllowed('http://localhost:3000', 'database')).toThrow(/未知の接続先種別/);
  });

  test('kind 省略時は app として判定される', async () => {
    const { assertAllowed } = await loadGuard('local');

    expect(() => assertAllowed('http://localhost:3000')).not.toThrow();
    expect(() => assertAllowed(PROD_APP)).toThrow(/本番環境への接続は禁止/);
  });
});

describe('環境ごとの設定', () => {
  test('VERIFY_ENV に応じた env ファイルを指す', async () => {
    const local = await loadGuard('local');
    expect(local.VERIFY_ENV).toBe('local');
    expect(local.ENV_FILE).toBe('.env.local');

    const staging = await loadGuard('staging');
    expect(staging.VERIFY_ENV).toBe('staging');
    expect(staging.ENV_FILE).toBe('.env.verify.staging');
  });

  test('VERIFY_ENV 未指定なら local として扱う', async () => {
    vi.resetModules();
    vi.stubEnv('VERIFY_ENV', undefined);
    const { VERIFY_ENV, ENV_FILE } = await import('./guard.mjs');

    expect(VERIFY_ENV).toBe('local');
    expect(ENV_FILE).toBe('.env.local');
  });
});

describe('bypassHeaders: staging の保護を通り抜けるヘッダー', () => {
  test('STAGING_BYPASS_SECRET があれば x-staging-bypass にその値を入れる', async () => {
    const { bypassHeaders } = await loadGuard('staging');
    vi.stubEnv('STAGING_BYPASS_SECRET', SECRET);

    expect(bypassHeaders()).toEqual({ 'x-staging-bypass': SECRET });
  });

  test('ヘッダー名は src/constants/staging.ts の STAGING_BYPASS_HEADER と一致する', async () => {
    const { bypassHeaders } = await loadGuard('staging');
    const { STAGING_BYPASS_HEADER } = await import('../../src/constants/staging');
    vi.stubEnv('STAGING_BYPASS_SECRET', SECRET);

    expect(Object.keys(bypassHeaders())).toEqual([STAGING_BYPASS_HEADER]);
  });

  test('STAGING_BYPASS_SECRET が無ければ空オブジェクト（ローカル）', async () => {
    const { bypassHeaders } = await loadGuard('local');
    vi.stubEnv('STAGING_BYPASS_SECRET', undefined);

    expect(bypassHeaders()).toEqual({});
  });

  test('STAGING_BYPASS_SECRET が空文字なら空オブジェクト（空の値でヘッダーを送らない）', async () => {
    const { bypassHeaders } = await loadGuard('staging');
    vi.stubEnv('STAGING_BYPASS_SECRET', '');

    expect(bypassHeaders()).toEqual({});
  });

  test('旧 Vercel のシークレット・ヘッダーは使わない', async () => {
    const { bypassHeaders } = await loadGuard('staging');
    vi.stubEnv('STAGING_BYPASS_SECRET', undefined);
    vi.stubEnv('VERCEL_AUTOMATION_BYPASS_SECRET', SECRET);

    expect(bypassHeaders()).toEqual({});
  });

  test('呼び出し時点の環境変数を読む（環境変数ファイルの読み込み後に呼べば反映される）', async () => {
    vi.stubEnv('STAGING_BYPASS_SECRET', undefined);
    const { bypassHeaders } = await loadGuard('staging');
    expect(bypassHeaders()).toEqual({});

    vi.stubEnv('STAGING_BYPASS_SECRET', SECRET);
    expect(bypassHeaders()).toEqual({ 'x-staging-bypass': SECRET });
  });
});

describe('シークレットの値を漏らさない', () => {
  test('assertAllowed の拒否メッセージにシークレットの値が含まれない', async () => {
    vi.stubEnv('STAGING_BYPASS_SECRET', SECRET);
    const { assertAllowed } = await loadGuard('staging');

    for (const url of [PROD_APP, DRAFT_APP, 'http://localhost:3000', undefined, 'not-a-url']) {
      let message = '';
      try {
        assertAllowed(url, 'app');
      } catch (err) {
        message = err.message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain(SECRET);
    }
  });
});

describe('session.mjs: Playwright のリクエストに通り抜けのヘッダーを付ける', () => {
  /** 環境変数ファイルを読まない（Supabase の URL・キーが揃っていれば読み込みを省く）状態で読み込む */
  async function loadSession(verifyEnv, secret) {
    vi.resetModules();
    // 念のため，素の fetch が呼ばれたら失敗させる（実ネットワークに出さない）
    vi.stubGlobal('fetch', () => {
      throw new Error('テスト中に実ネットワークへ接続しようとしました');
    });
    vi.stubEnv('VERIFY_ENV', verifyEnv);
    vi.stubEnv('VERIFY_BASE_URL', verifyEnv === 'staging' ? STAGING_APP : 'http://localhost:3000');
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      verifyEnv === 'staging' ? STAGING_SUPABASE : 'http://127.0.0.1:54321',
    );
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'dummy-service-role-key');
    vi.stubEnv('STAGING_BYPASS_SECRET', secret);
    return import('./session.mjs');
  }

  test('STAGING_BYPASS_SECRET があれば BYPASS_HEADERS は x-staging-bypass だけ', async () => {
    const { BYPASS_HEADERS } = await loadSession('staging', SECRET);

    expect(BYPASS_HEADERS).toEqual({ 'x-staging-bypass': SECRET });
  });

  test('STAGING_BYPASS_SECRET が無ければ BYPASS_HEADERS は空', async () => {
    const { BYPASS_HEADERS } = await loadSession('local', undefined);

    expect(BYPASS_HEADERS).toEqual({});
  });

  test('launchLoggedIn のブラウザコンテキストに x-staging-bypass が付く', async () => {
    const { launchLoggedIn } = await loadSession('staging', SECRET);

    await launchLoggedIn({ role: null });

    expect(playwright.contexts).toHaveLength(1);
    expect(playwright.contexts[0].extraHTTPHeaders).toEqual({ 'x-staging-bypass': SECRET });
    for (const headers of playwright.extraHeaders) {
      expect(headers).toEqual({ 'x-staging-bypass': SECRET });
    }
  });

  test('ローカルではブラウザコンテキストに通り抜けのヘッダーを付けない', async () => {
    const { launchLoggedIn } = await loadSession('local', undefined);

    await launchLoggedIn({ role: null });

    expect(playwright.contexts[0].extraHTTPHeaders ?? {}).toEqual({});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('staging で本番の URL を指定すると読み込み時に拒否される', async () => {
    vi.resetModules();
    vi.stubGlobal('fetch', () => {
      throw new Error('テスト中に実ネットワークへ接続しようとしました');
    });
    vi.stubEnv('VERIFY_ENV', 'staging');
    vi.stubEnv('VERIFY_BASE_URL', PROD_APP);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STAGING_SUPABASE);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'dummy-service-role-key');

    await expect(import('./session.mjs')).rejects.toThrow(/本番環境への接続は禁止/);
  });
});
