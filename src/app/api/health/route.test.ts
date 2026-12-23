// @vitest-environment node
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

// このエンドポイントは認証を通さない（SPEC_02「認証不要な公開エンドポイント」）。
// 将来うっかり認証・DB アクセスが足された場合に落ちるよう、依存を「呼ばれたら失敗」にしておく。
const createApiClient = vi.fn(async () => {
  throw new Error('health は Supabase クライアントを作ってはならない');
});
const requireAuth = vi.fn(async () => {
  throw new Error('health は認証を要求してはならない');
});

vi.mock('@/lib/supabase/api', () => ({ createApiClient }));
vi.mock('@/lib/auth/session', () => ({ requireAuth }));

import { GET, dynamic } from './route';

// 実行環境に値が入っていても結果が変わらないよう、既定は未設定に揃える
const ENV_KEYS = ['APP_COMMIT_SHA', 'APP_ENV', 'VERCEL_GIT_COMMIT_SHA', 'VERCEL_ENV'] as const;

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of ENV_KEYS) vi.stubEnv(key, undefined as unknown as string);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/health', () => {
  test('認証情報・x-org-id なしで 200 と JSON を返す（認証・DB に触れない）', async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(createApiClient).not.toHaveBeenCalled();
    expect(requireAuth).not.toHaveBeenCalled();
  });

  test('環境変数が未設定なら commit: null / env: local を返す', async () => {
    const res = await GET();

    expect(await res.json()).toEqual({ commit: null, env: 'local' });
  });

  test('環境変数が空文字なら commit: null / env: local を返す', async () => {
    vi.stubEnv('APP_COMMIT_SHA', '');
    vi.stubEnv('APP_ENV', '');

    expect(await (await GET()).json()).toEqual({ commit: null, env: 'local' });
  });

  test('APP_COMMIT_SHA / APP_ENV が設定されていればその値をそのまま返す', async () => {
    vi.stubEnv('APP_COMMIT_SHA', 'abc1234def5678');
    vi.stubEnv('APP_ENV', 'staging');

    const res = await GET();

    expect(await res.json()).toEqual({ commit: 'abc1234def5678', env: 'staging' });
  });

  test('APP_COMMIT_SHA だけ設定なら env は local', async () => {
    vi.stubEnv('APP_COMMIT_SHA', 'abc1234def5678');

    expect(await (await GET()).json()).toEqual({ commit: 'abc1234def5678', env: 'local' });
  });

  test('APP_ENV だけ設定なら commit は null', async () => {
    vi.stubEnv('APP_ENV', 'production');

    expect(await (await GET()).json()).toEqual({ commit: null, env: 'production' });
  });

  test('ホスティング固有の VERCEL_* は読まない', async () => {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'vercel-commit');
    vi.stubEnv('VERCEL_ENV', 'preview');

    expect(await (await GET()).json()).toEqual({ commit: null, env: 'local' });
  });

  test('APP_* と VERCEL_* が両方あれば APP_* を返す', async () => {
    vi.stubEnv('APP_COMMIT_SHA', 'app-commit');
    vi.stubEnv('APP_ENV', 'staging');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'vercel-commit');
    vi.stubEnv('VERCEL_ENV', 'preview');

    expect(await (await GET()).json()).toEqual({ commit: 'app-commit', env: 'staging' });
  });

  test('返すキーは commit と env のちょうど 2 つだけ', async () => {
    vi.stubEnv('APP_COMMIT_SHA', 'abc1234def5678');
    vi.stubEnv('APP_ENV', 'production');

    const body = await (await GET()).json();

    expect(Object.keys(body).sort()).toEqual(['commit', 'env']);
  });

  test('秘密情報（サービスロールキー・staging のシークレット等）を本文に含めない', async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'super-secret-service-role-key');
    vi.stubEnv('STAGING_BYPASS_SECRET', 'super-secret-bypass');
    vi.stubEnv('STAGING_BASIC_AUTH_PASSWORD', 'super-secret-password');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example-secret.supabase.co');
    vi.stubEnv('APP_COMMIT_SHA', 'abc1234def5678');
    vi.stubEnv('APP_ENV', 'staging');

    const text = await (await GET()).text();

    expect(text).not.toContain('super-secret-service-role-key');
    expect(text).not.toContain('super-secret-bypass');
    expect(text).not.toContain('super-secret-password');
    expect(text).not.toContain('example-secret.supabase.co');
  });

  test('環境変数はリクエストごとに読む（デプロイ切り替えが即座に反映される）', async () => {
    vi.stubEnv('APP_COMMIT_SHA', 'old-commit');
    vi.stubEnv('APP_ENV', 'staging');
    expect(await (await GET()).json()).toEqual({ commit: 'old-commit', env: 'staging' });

    vi.stubEnv('APP_COMMIT_SHA', 'new-commit');
    expect(await (await GET()).json()).toEqual({ commit: 'new-commit', env: 'staging' });

    // 静的化されるとビルド時の値が固定で返るため、動的レンダリングを明示する
    expect(dynamic).toBe('force-dynamic');
  });
});
