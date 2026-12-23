// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// launchLoggedIn が検証用ユーザーをどのかるた会に所属させるかを検証する．
// Supabase とブラウザは偽物に差し替え，書き込みの内容だけを記録する（実際の DB には接続しない）
const db = vi.hoisted(() => ({ upserts: [] }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      admin: {
        createUser: async () => ({ data: {}, error: null }),
        generateLink: async () => ({
          data: { user: { id: 'verify-user' }, properties: { hashed_token: 'dummy-token' } },
          error: null,
        }),
      },
    },
    from: (table) => ({
      upsert: async (row) => {
        db.upserts.push({ table, row });
        return { data: null, error: null };
      },
    }),
  }),
}));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { verifyOtp: async () => ({ error: null }) } }),
}));
vi.mock('playwright', () => ({
  chromium: {
    launch: async () => ({
      newContext: async () => ({
        setExtraHTTPHeaders: async () => {},
        addCookies: async () => {},
        newPage: async () => ({ on: () => {} }),
      }),
    }),
  },
}));

const OTHER_ORG_ID = 'verify-other-org';

/** 所属（memberships）への書き込みの一覧 */
const memberships = () => db.upserts.filter((u) => u.table === 'memberships').map((u) => u.row);

let session;

// 接続先は session.mjs の読み込み時に確定するため，環境変数を固定してから読み込む
beforeEach(async () => {
  db.upserts.length = 0;
  vi.resetModules();
  vi.stubEnv('VERIFY_ENV', 'local');
  vi.stubEnv('VERIFY_BASE_URL', 'http://localhost:3000');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'dummy-service-role-key');
  // ランナー経由と同じく，実行 ID と実行用の会は環境変数で渡す（無いと読み込み時に会を作りに行く）
  vi.stubEnv('VERIFY_RUN_ID', '260101000000-abcdef');
  vi.stubEnv('VERIFY_RUN_ORG_ID', 'verify-run-org');
  session = await import('./session.mjs');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('launchLoggedIn: 検証用ユーザーの所属先', () => {
  test('orgId を渡すと，その会だけに指定ロールで所属する（TEST_ORG_ID の所属には書き込まない）', async () => {
    await session.launchLoggedIn({ role: 'editor', orgId: OTHER_ORG_ID });

    expect(memberships()).toEqual([
      { user_id: 'verify-user', org_id: OTHER_ORG_ID, role: 'editor' },
    ]);
  });

  test('orgId を省略すると TEST_ORG_ID に指定ロールで所属する', async () => {
    await session.launchLoggedIn({ role: 'viewer' });

    expect(memberships()).toEqual([
      { user_id: 'verify-user', org_id: session.TEST_ORG_ID, role: 'viewer' },
    ]);
  });
});
