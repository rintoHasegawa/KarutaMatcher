// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  SEED_ORG_ID,
  addOrg,
  addUser,
  createDb,
  createFakeClient,
} from './__fixtures__/fake-db.mjs';

// session.mjs がどの実行（実行 ID とかるた会）を使うかを検証する（Issue #333・#334）．
// Supabase はメモリ上の偽の DB，ブラウザは偽物に差し替える（実際の DB には接続しない）．

const supabase = vi.hoisted(() => ({ client: null }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => supabase.client }));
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

const RUN_ID = '260101000000-abcdef';

let db;
let messages;

/** 実行の環境変数を指定して session.mjs を読み込む */
function loadSession({ runId, orgId } = {}) {
  vi.resetModules();
  vi.stubEnv('VERIFY_RUN_ID', runId);
  vi.stubEnv('VERIFY_RUN_ORG_ID', orgId);
  return import('./session.mjs');
}

beforeEach(() => {
  db = createDb({ autojoin: true });
  addOrg(db, 'テストかるた会', addUser(db, 'member@example.com').id, SEED_ORG_ID);
  supabase.client = createFakeClient(db);
  messages = [];
  vi.spyOn(console, 'error').mockImplementation((message) => messages.push(message));
  vi.stubGlobal('fetch', () => {
    throw new Error('テスト中に実ネットワークへ接続しようとしました');
  });
  vi.stubEnv('VERIFY_ENV', 'local');
  vi.stubEnv('VERIFY_BASE_URL', 'http://localhost:3000');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'dummy-service-role-key');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('session.mjs: 使う実行の決め方', () => {
  test('ランナーが渡した実行 ID と会をそのまま使い，新しい会は作らない', async () => {
    const session = await loadSession({ runId: RUN_ID, orgId: 'runner-org' });

    expect(session.RUN_ID).toBe(RUN_ID);
    expect(session.TEST_ORG_ID).toBe('runner-org');
    expect(db.ops).toEqual([]);
    expect(messages).toEqual([]);
  });

  test('環境変数が無ければ新しい実行を始め，その消し方を表示する', async () => {
    const first = await loadSession();
    const second = await loadSession();

    expect(second.RUN_ID).not.toBe(first.RUN_ID);
    for (const session of [first, second]) {
      const org = db.tables.organizations.find((o) => o.id === session.TEST_ORG_ID);
      expect(org.name).toBe(`verify-run-${session.RUN_ID}`);
      expect(messages.join('\n')).toContain(
        `node scripts/browser-verify/cleanup.mjs ${session.RUN_ID}`,
      );
    }
  });

  test('VERIFY_RUN_ID だけを渡して繰り返すと，同じ会を使い回す', async () => {
    const first = await loadSession({ runId: RUN_ID });
    const second = await loadSession({ runId: RUN_ID });

    expect(first.RUN_ID).toBe(RUN_ID);
    expect(second.TEST_ORG_ID).toBe(first.TEST_ORG_ID);
    expect(messages.join('\n')).toContain(`cleanup.mjs ${RUN_ID}`);
  });

  test.each([{ runId: '260101' }, { runId: '%', orgId: 'runner-org' }])(
    '実行 ID の形が不正（%j）なら，DB に触れずに失敗する',
    async (env) => {
      await expect(loadSession(env)).rejects.toThrow('実行 ID の形が不正');

      expect(db.ops).toEqual([]);
    },
  );
});

describe('session.mjs: シナリオが作るデータ', () => {
  test('追加の会とログインしたユーザーに実行 ID が入り，その実行の後始末で残らず消える', async () => {
    const before = structuredClone(db.tables);
    const { RUN_ID: runId, createVerifyOrg, launchLoggedIn } = await loadSession();
    const { cleanupRun } = await import('./verify-run.mjs');

    const orgId = await createVerifyOrg('共同編集');
    await launchLoggedIn({ role: 'editor', orgId });
    await launchLoggedIn({ role: 'master' });

    const org = db.tables.organizations.find((o) => o.id === orgId);
    expect(org.name).toBe(`verify-run-${runId}-共同編集`);
    const users = db.tables.auth_users.filter((u) => u.email.includes(runId));
    expect(users.map((u) => u.email).sort()).toEqual([
      `browser-verify-editor@run-${runId}.example.test`,
      `browser-verify-master@run-${runId}.example.test`,
    ]);
    // ローカルのトリガーで入ったテストかるた会からは外れている
    const seedMembers = db.tables.memberships.filter((m) => m.org_id === SEED_ORG_ID);
    expect(seedMembers).toEqual(before.memberships);

    await cleanupRun(runId);
    for (const [table, rows] of Object.entries(db.tables)) {
      expect({ table, rows }).toEqual({ table, rows: before[table] ?? [] });
    }
  });
});
