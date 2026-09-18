import { describe, test, expect, vi, afterEach } from 'vitest';

// 接続先ガードの判定のみを検証する（実際の接続は一切行わない）。
// VERIFY_ENV はモジュール読み込み時に確定するため、環境ごとに読み直す。
async function loadGuard(verifyEnv) {
  vi.resetModules();
  vi.stubEnv('VERIFY_ENV', verifyEnv);
  return import('./guard.mjs');
}

const PROD_APP = 'https://karuta-matcher.vercel.app';
const PROD_SUPABASE = 'https://fbgoamakfiijmcjhozzu.supabase.co';
const STAGING_APP = 'https://karuta-matcher-git-main-rintohasegawas-projects.vercel.app';
const STAGING_SUPABASE = 'https://iyqxjjopmjjnbgpsuiby.supabase.co';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('assertAllowed: 本番への接続は VERIFY_ENV に関わらず拒否される', () => {
  test.each([
    ['local', PROD_APP, 'app'],
    ['local', PROD_SUPABASE, 'supabase'],
    ['staging', PROD_APP, 'app'],
    ['staging', PROD_SUPABASE, 'supabase'],
  ])('VERIFY_ENV=%s で %s（%s）は例外', async (env, url, kind) => {
    const { assertAllowed } = await loadGuard(env);

    expect(() => assertAllowed(url, kind)).toThrow(/本番環境への接続は禁止/);
  });

  test('本番ホストは種別を偽っても拒否される（app として渡した Supabase 本番）', async () => {
    const { assertAllowed } = await loadGuard('staging');

    expect(() => assertAllowed(PROD_SUPABASE, 'app')).toThrow(/本番環境への接続は禁止/);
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
