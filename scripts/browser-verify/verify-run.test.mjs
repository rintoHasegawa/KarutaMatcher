// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  SEED_ORG_ID,
  addMembership,
  addOrg,
  addRow,
  addUser,
  createDb,
  createFakeClient,
} from './__fixtures__/fake-db.mjs';
import {
  assertRunId,
  cleanupCommand,
  cleanupOrg,
  cleanupRun,
  ensureRunOrg,
  isRunId,
  leaveSeedOrg,
  newRunId,
  runIdOfEmail,
  runIdOfOrgName,
  runOrgName,
  runStartedAt,
  runUserEmail,
} from './verify-run.mjs';

// 実行ごとの検証データの用意と後始末（Issue #333・#334）を検証する．
// 消してはいけないものが残ることは，メモリ上の偽の DB（fake-db.mjs）に残った行で確かめる（実際の DB には接続しない）．

const supabase = vi.hoisted(() => ({ client: null, connections: 0 }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    supabase.connections += 1;
    return supabase.client;
  },
}));

const RUN_ID = '260101000000-abcdef';
/** 同じ秒に始まった別の実行 */
const SAME_SECOND_RUN_ID = '260101000000-abcdee';
/** 乱数の部分が同じ別の実行 */
const SAME_RANDOM_RUN_ID = '260101000001-abcdef';

const INVALID_RUN_IDS = [
  undefined,
  null,
  '',
  ' ',
  '%',
  '260101000000',
  '260101000000-',
  '260101000000-abcde',
  '26010100000-abcdef',
  '-abcdef',
  '260101000000-abcdef0',
  '0260101000000-abcdef',
  ' 260101000000-abcdef',
  '260101000000-abcdef ',
  '260101000000-abcdef\n',
  '260101000000-abcde%',
  '260101000000-%',
  '260101000000-abcde_',
  '260101000000-ABCDEF',
  '260101000000-abcdef-共同編集',
  'verify-run-260101000000-abcdef',
];

let db;

/** 偽の DB を差し替える */
function useDb(next) {
  db = next;
  supabase.client = createFakeClient(db);
}

/** 実行 1 回分のデータ: 実行用の会・シナリオが追加で作った会・ロールごとのユーザー */
function addRun(target, runId) {
  const users = ['master', 'editor', 'viewer'].map((role) =>
    addUser(target, `browser-verify-${role}@run-${runId}.example.test`),
  );
  for (const suffix of ['', '-共同編集']) {
    const org = addOrg(target, `verify-run-${runId}${suffix}`, users[0].id);
    addMembership(target, users[1].id, org.id);
  }
  // テストかるた会から外す前に中断した場合の所属
  addMembership(target, users[2].id, SEED_ORG_ID);
}

/** RUN_ID の後始末で消してはいけないデータだけが入った DB */
function createOthers() {
  const others = createDb();
  const member = addUser(others, 'member@example.com');
  addOrg(others, 'テストかるた会', member.id, SEED_ORG_ID);
  for (const name of [
    '東京かるた会',
    'verify-fixture',
    'verify-共同編集',
    'verify-run-',
    'verify-run-共同編集',
    // 実行 ID を含むが，その実行の会の名前の形ではない
    `verify-run-${RUN_ID}0`,
    `verify-run-${RUN_ID}共同編集`,
    `verify-${RUN_ID}`,
    `東京かるた会 verify-run-${RUN_ID}`,
  ]) {
    addOrg(others, name, member.id);
  }
  for (const email of [
    'browser-verify-master@example.test',
    `browser-verify-master@run-${RUN_ID}.example.test.example.com`,
    `browser-verify-master@run-${RUN_ID}0.example.test`,
    `member@run-${RUN_ID}.example.test`,
  ]) {
    addMembership(others, addUser(others, email).id, SEED_ORG_ID);
  }
  addRow(others, 'auth_users', { email: null });
  addRun(others, SAME_SECOND_RUN_ID);
  addRun(others, SAME_RANDOM_RUN_ID);
  return others;
}

/** 消してはいけないデータと RUN_ID のデータが入った DB を使い，消してはいけない行だけの写しを返す */
function useDbWithRun() {
  const others = createOthers();
  const kept = structuredClone(others.tables);
  addRun(others, RUN_ID);
  useDb(others);
  return kept;
}

beforeEach(() => {
  vi.stubGlobal('fetch', () => {
    throw new Error('テスト中に実ネットワークへ接続しようとしました');
  });
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'dummy-service-role-key');
  supabase.connections = 0;
  useDb(createDb());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('実行 ID と名前・メールアドレスの対応', () => {
  test('新しい実行 ID は正しい形で，開始日時（UTC）を取り出せる', () => {
    const startedAt = new Date('2026-12-23T04:05:06.789Z');
    const runId = newRunId(startedAt);

    expect(assertRunId(runId)).toBe(runId);
    expect(runId).toMatch(/^261223040506-/);
    expect(runStartedAt(runId)).toEqual(new Date('2026-12-23T04:05:06Z'));
  });

  test('同じ時刻に始めた実行でも ID は異なる', () => {
    const now = new Date('2026-12-23T04:05:06Z');

    expect(new Set(Array.from({ length: 20 }, () => newRunId(now))).size).toBeGreaterThan(1);
  });

  test('会の名前は verify-run-<ID>（追加の会はラベル付き）で，ID を取り出せる', () => {
    expect(runOrgName(RUN_ID)).toBe(`verify-run-${RUN_ID}`);
    expect(runOrgName(RUN_ID, '共同編集')).toBe(`verify-run-${RUN_ID}-共同編集`);
    expect(runIdOfOrgName(runOrgName(RUN_ID))).toBe(RUN_ID);
    expect(runIdOfOrgName(runOrgName(RUN_ID, '共同編集'))).toBe(RUN_ID);
    // ラベルが別の実行 ID の形でも，取り出すのは自分の ID
    expect(runIdOfOrgName(runOrgName(RUN_ID, SAME_SECOND_RUN_ID))).toBe(RUN_ID);
  });

  test('メールアドレスは browser-verify-<ロール>@run-<ID>.example.test で，ID を取り出せる', () => {
    expect(runUserEmail(RUN_ID, 'editor')).toBe(`browser-verify-editor@run-${RUN_ID}.example.test`);
    expect(runIdOfEmail(runUserEmail(RUN_ID, 'editor'))).toBe(RUN_ID);
  });

  test.each(['verify-fixture', 'verify-共同編集', 'テストかるた会', `verify-run-${RUN_ID}0`, ''])(
    '実行の会でない名前（%j）からは ID を取り出さない',
    (name) => {
      expect(runIdOfOrgName(name)).toBeNull();
    },
  );

  test.each([
    'browser-verify-master@example.test',
    `member@run-${RUN_ID}.example.test`,
    `browser-verify-master@run-${RUN_ID}.example.test.example.com`,
    undefined,
    null,
  ])('検証用ユーザーでないメールアドレス（%j）からは ID を取り出さない', (email) => {
    expect(runIdOfEmail(email)).toBeNull();
  });

  test.each(INVALID_RUN_IDS)('形が不正な ID（%j）では名前もメールアドレスも作らない', (runId) => {
    expect(isRunId(runId)).toBe(false);
    expect(() => runOrgName(runId)).toThrow('実行 ID の形が不正');
    expect(() => runUserEmail(runId, 'master')).toThrow('実行 ID の形が不正');
  });

  test('消し方の案内は，その実行 ID を cleanup.mjs に渡すコマンド', () => {
    expect(cleanupCommand(RUN_ID)).toBe(`node scripts/browser-verify/cleanup.mjs ${RUN_ID}`);
  });
});

describe('ensureRunOrg', () => {
  test('区分 5 つと A〜F 級の選手 6 名だけが入った実行用の会を作る', async () => {
    const orgId = await ensureRunOrg(RUN_ID);

    expect(db.tables.organizations).toHaveLength(1);
    expect(db.tables.organizations[0]).toMatchObject({ id: orgId, name: `verify-run-${RUN_ID}` });
    expect(db.tables.grade_options).toHaveLength(5);
    expect(db.tables.players.map((p) => p.rank)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    for (const player of db.tables.players) {
      expect(player.org_id).toBe(orgId);
      expect(player.name).toMatch(/^verify-/);
    }
    expect(db.tables.matches ?? []).toEqual([]);
  });

  test('同じ ID で繰り返すと同じ会を使い回し，データを増やさない', async () => {
    const first = await ensureRunOrg(RUN_ID);
    const before = structuredClone(db.tables);

    expect(await ensureRunOrg(RUN_ID)).toBe(first);
    expect(db.tables).toEqual(before);
  });
});

describe('leaveSeedOrg', () => {
  test('指定したユーザーのテストかるた会の所属と，その変更履歴だけを消す', async () => {
    const member = addUser(db, 'member@example.com');
    addOrg(db, 'テストかるた会', member.id, SEED_ORG_ID);
    const user = addUser(db, runUserEmail(RUN_ID, 'master'));
    addOrg(db, runOrgName(RUN_ID), user.id);
    const before = structuredClone(db.tables);
    addMembership(db, user.id, SEED_ORG_ID);

    await leaveSeedOrg(supabase.client, user.id);

    expect(db.tables).toEqual(before);
  });
});

describe('cleanupRun', () => {
  test('その実行の会・従属データ・ユーザーだけを消し，ほかのデータはすべて残す', async () => {
    const kept = useDbWithRun();

    const removed = await cleanupRun(RUN_ID);

    expect(db.tables).toEqual(kept);
    expect(removed).toEqual({ organizations: 2, players: 2, attendanceSheets: 2, users: 3 });
  });

  test('会の検索が余分な行を返しても，ほかの会は消さない', async () => {
    const kept = useDbWithRun();
    db.looseSearch = true;

    await cleanupRun(RUN_ID);

    expect(db.tables).toEqual(kept);
  });

  test('対象の会もユーザーも無ければ，何も消さない', async () => {
    useDb(createOthers());
    const before = structuredClone(db.tables);

    const removed = await cleanupRun(RUN_ID);

    expect(db.tables).toEqual(before);
    expect(removed).toEqual({ organizations: 0, players: 0, attendanceSheets: 0, users: 0 });
  });

  test('ユーザーの一覧が 1 ページに収まらなくても，後ろのページのユーザーまで消す', async () => {
    for (let i = 0; i < 1000; i++) addRow(db, 'auth_users', { email: `member${i}@example.com` });
    const kept = structuredClone(db.tables.auth_users);
    addUser(db, runUserEmail(RUN_ID, 'master'));

    await cleanupRun(RUN_ID);

    expect(db.tables.auth_users).toEqual(kept);
  });

  test.each(INVALID_RUN_IDS)('形が不正な ID（%j）は，DB に触れる前に例外にする', async (runId) => {
    useDbWithRun();
    const before = structuredClone(db.tables);

    await expect(cleanupRun(runId)).rejects.toThrow('実行 ID の形が不正');

    expect(supabase.connections).toBe(0);
    expect(db.ops).toEqual([]);
    expect(db.tables).toEqual(before);
  });

  test.each([
    ['会の検索', 'organizations', 'select'],
    ['選手の削除', 'players', 'delete'],
    ['会の削除', 'organizations', 'delete'],
    ['ユーザーの一覧', 'auth_users', 'select'],
    ['ユーザーの削除', 'auth_users', 'delete'],
  ])('%sに 2 回失敗しても，やり直して消し終える', async (_label, table, op) => {
    vi.useFakeTimers();
    const kept = useDbWithRun();
    db.failures = [{ table, op, times: 2 }];

    const cleaning = cleanupRun(RUN_ID);
    await vi.runAllTimersAsync();

    // 件数は，やり直しの前に消した分も含めて 1 回ずつ数える
    expect(await cleaning).toEqual({ organizations: 2, players: 2, attendanceSheets: 2, users: 3 });
    expect(db.tables).toEqual(kept);
  });

  test('3 回失敗したら例外にし，それ以上はやり直さない', async () => {
    vi.useFakeTimers();
    useDbWithRun();
    db.failures = [{ table: 'players', op: 'delete', times: Infinity }];

    const cleaning = expect(cleanupRun(RUN_ID)).rejects.toThrow('fake failure: delete players');
    await vi.runAllTimersAsync();
    await cleaning;

    const attempts = db.ops.filter((o) => o.table === 'players' && o.op === 'delete');
    expect(attempts).toHaveLength(3);
  });
});

describe('cleanupOrg', () => {
  test.each(['verify-直接作成', 'verify-fixture'])(
    '実行 ID の無い verify- の会（%s）を，その従属データごと消し，ほかは残す',
    async (name) => {
      useDb(createOthers());
      const { id: userId } = db.tables.auth_users[0];
      const kept = structuredClone(db.tables);
      const org = addOrg(db, name, userId);

      const removed = await cleanupOrg(org.id);

      expect(db.tables).toEqual(kept);
      expect(removed).toEqual({ organizations: 1, players: 1, attendanceSheets: 1, users: 0 });
    },
  );

  test.each([
    ['普通の会', '東京かるた会', '検証データではない'],
    ['途中に verify- を含む会', '東京 verify-会', '検証データではない'],
    ['実行の会', `verify-run-${RUN_ID}`, RUN_ID],
    ['実行が追加で作った会', `verify-run-${RUN_ID}-共同編集`, RUN_ID],
  ])('%sは拒否し，何も消さない', async (_label, name, message) => {
    const org = addOrg(db, name, addUser(db, 'member@example.com').id);
    const before = structuredClone(db.tables);

    await expect(cleanupOrg(org.id)).rejects.toThrow(message);

    expect(db.tables).toEqual(before);
  });

  test.each(['00000000-0000-0000-0000-000000000000', '', undefined])(
    '存在しない id（%j）は拒否し，何も消さない',
    async (orgId) => {
      useDb(createOthers());
      const before = structuredClone(db.tables);

      await expect(cleanupOrg(orgId)).rejects.toThrow('見つかりません');

      expect(db.tables).toEqual(before);
    },
  );
});
