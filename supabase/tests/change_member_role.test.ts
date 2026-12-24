// @vitest-environment node
/**
 * メンバーの権限を変える DB 関数 change_member_role の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: SPEC_02「マスターの昇格・降格」「ログインユーザーと選手の結びつけ」。
 * 対象: supabase/migrations/20261223020000_change_member_role.sql
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 * 順番を固定した同時実行の検証は，psql で片方のトランザクションを開いたままにして行う（docker が使えないときはスキップ）。
 */
import { execFile, type ChildProcess } from 'node:child_process';

import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  anonClient,
  cleanupOrgs,
  createOrg,
  createTestUser,
  deleteUsers,
  logsOf,
  psql,
  psqlAvailable,
  serviceClient,
  userClient,
  type TestUser,
} from './audit-test-helpers';

const DB_CONTAINER = process.env.SUPABASE_TEST_DB_CONTAINER ?? 'supabase_db_KarutaMatcher';

let org = '';
let otherOrg = '';
const extraOrgs: string[] = [];
const extraUsers: string[] = [];
let masterA: TestUser;
let masterB: TestUser;
let masterC: TestUser;
let editor: TestUser;
let viewer: TestUser;
let serviceAdmin: TestUser;
let outsider: TestUser; // otherOrg の master

beforeAll(async () => {
  [org, otherOrg] = await Promise.all([createOrg('role'), createOrg('role-other')]);
  [masterA, masterB, masterC, editor, viewer, serviceAdmin, outsider] = await Promise.all(
    ['ma', 'mb', 'mc', 'editor', 'viewer', 'admin', 'outsider'].map((label) => createTestUser(`r-${label}`)),
  );
  await addMember(outsider.id, otherOrg, 'master');
}, 60000);

afterAll(async () => {
  await cleanupOrgs([org, otherOrg, ...extraOrgs].filter(Boolean));
  await deleteUsers([
    ...[masterA, masterB, masterC, editor, viewer, serviceAdmin, outsider].filter(Boolean).map((u) => u.id),
    ...extraUsers,
  ]);
}, 60000);

/** org のメンバーを指定した構成に作り直す */
async function setMembers(rows: [TestUser, string][]) {
  const { error } = await admin.from('memberships').delete().eq('org_id', org);
  expect(error).toBeNull();
  for (const [user, role] of rows) await addMember(user.id, org, role);
}

/** 既定の構成: master 2 人・editor・viewer・admin */
beforeEach(async () => {
  await setMembers([
    [masterA, 'master'],
    [masterB, 'master'],
    [editor, 'editor'],
    [viewer, 'viewer'],
    [serviceAdmin, 'admin'],
  ]);
});

type Options = { player?: string | null; orgId?: string; client?: SupabaseClient };

/** actor が target の権限を role に変える．拒否されたら RAISE のメッセージ，成功なら null */
async function change(actor: TestUser, target: TestUser, role: string | null, options: Options = {}) {
  const { error } = await (options.client ?? admin).rpc('change_member_role', {
    p_org_id: options.orgId ?? org,
    p_actor_id: actor.id,
    p_user_id: target.id,
    p_role: role,
    ...('player' in options && { p_set_player: true, p_player_id: options.player }),
  });
  return error?.message ?? null;
}

async function members(orgId = org): Promise<Record<string, { role: string; player_id: string | null }>> {
  const { data, error } = await admin.from('memberships').select('user_id, role, player_id').eq('org_id', orgId);
  expect(error).toBeNull();
  return Object.fromEntries(data!.map(({ user_id, ...rest }) => [user_id, rest]));
}

const roleOf = async (user: TestUser) => (await members())[user.id]?.role;
const masterCount = async () => Object.values(await members()).filter((m) => m.role === 'master').length;

async function createPlayer(values: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await admin
    .from('players')
    .insert({ org_id: org, name: `選手-${crypto.randomUUID().slice(0, 6)}`, ...values })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

async function linkPlayer(user: TestUser, playerId: string) {
  const { error } = await admin
    .from('memberships')
    .update({ player_id: playerId })
    .eq('org_id', org)
    .eq('user_id', user.id);
  expect(error).toBeNull();
}

describe('昇格・降格', () => {
  it('master がほかのメンバーを master にでき，昇格した人は昇格させた人を降格できる', async () => {
    expect(await change(masterA, editor, 'master')).toBeNull();
    expect(await roleOf(editor)).toBe('master');
    expect(await change(editor, masterA, 'viewer')).toBeNull();
    expect(await roleOf(masterA)).toBe('viewer');
  });

  it('変えるのは指定した会の相手の行だけ', async () => {
    await addMember(editor.id, otherOrg, 'editor');
    const before = await members();
    expect(await change(masterA, editor, 'viewer')).toBeNull();
    expect(await members()).toEqual({ ...before, [editor.id]: { role: 'viewer', player_id: null } });
    expect((await members(otherOrg))[editor.id].role).toBe('editor');
    await admin.from('memberships').delete().eq('org_id', otherOrg).eq('user_id', editor.id);
  });

  it('ほかに master がいれば自分から降りられる', async () => {
    expect(await change(masterA, masterA, 'editor')).toBeNull();
    expect(await roleOf(masterA)).toBe('editor');
  });

  it('admin も昇格・降格を行える．master がいない会でも master を作れる', async () => {
    expect(await change(serviceAdmin, masterA, 'editor')).toBeNull();
    await setMembers([
      [serviceAdmin, 'admin'],
      [viewer, 'viewer'],
    ]);
    expect(await change(serviceAdmin, viewer, 'master')).toBeNull();
    expect(await roleOf(viewer)).toBe('master');
  });
});

describe('拒否（何も変えない）', () => {
  it.each<[string, string, () => Promise<string | null>]>([
    ['admin への変更', 'member_role_invalid', () => change(masterA, editor, 'admin')],
    ['未知の権限', 'member_role_invalid', () => change(masterA, editor, 'owner')],
    ['権限が null', 'member_role_invalid', () => change(masterA, editor, null)],
    ['操作者が editor', 'member_role_actor_forbidden', () => change(editor, viewer, 'master')],
    ['操作者が editor で，自分を昇格', 'member_role_actor_forbidden', () => change(editor, editor, 'master')],
    ['操作者が viewer', 'member_role_actor_forbidden', () => change(viewer, masterA, 'viewer')],
    ['操作者が別の会の master', 'member_role_actor_forbidden', () => change(outsider, editor, 'master')],
    [
      '存在しない会',
      'member_role_actor_forbidden',
      () => change(masterA, editor, 'viewer', { orgId: crypto.randomUUID() }),
    ],
    ['相手が別の会のメンバー', 'member_role_target_not_found', () => change(masterA, outsider, 'editor')],
    ['相手が admin', 'member_role_admin_protected', () => change(masterA, serviceAdmin, 'editor')],
    ['admin が自分を変える', 'member_role_admin_protected', () => change(serviceAdmin, serviceAdmin, 'master')],
    [
      'ほかの master の選手を変える',
      'member_role_player_protected',
      () => change(masterA, masterB, 'editor', { player: null }),
    ],
    [
      'admin が master の選手を変える',
      'member_role_player_protected',
      () => change(serviceAdmin, masterB, 'master', { player: null }),
    ],
  ])('%s は %s', async (_label, expected, act) => {
    const before = [await members(), await members(otherOrg)];
    expect(await act()).toBe(expected);
    expect([await members(), await members(otherOrg)]).toEqual(before);
  });

  describe('最後の master（admin は人数に数えない）', () => {
    beforeEach(() =>
      setMembers([
        [masterA, 'master'],
        [serviceAdmin, 'admin'],
        [editor, 'editor'],
      ]),
    );

    it.each<[string, () => TestUser, string]>([
      ['本人が editor に降りる', () => masterA, 'editor'],
      ['本人が viewer に降りる', () => masterA, 'viewer'],
      ['admin が降格する', () => serviceAdmin, 'editor'],
    ])('%s のは member_role_last_master', async (_label, actor, role) => {
      expect(await change(actor(), masterA, role)).toBe('member_role_last_master');
      expect(await roleOf(masterA)).toBe('master');
    });

    it('別の会に master がいても数えない', async () => {
      await addMember(masterA.id, otherOrg, 'master');
      expect(await change(masterA, masterA, 'editor')).toBe('member_role_last_master');
      await admin.from('memberships').delete().eq('org_id', otherOrg).eq('user_id', masterA.id);
    });

    it('master のままにする変更は拒否しない', async () => {
      expect(await change(masterA, masterA, 'master')).toBeNull();
      expect(await roleOf(masterA)).toBe('master');
    });

    it('ほかの人を master にした後なら降りられる', async () => {
      expect(await change(masterA, editor, 'master')).toBeNull();
      expect(await change(masterA, masterA, 'editor')).toBeNull();
      expect(await masterCount()).toBe(1);
    });
  });
});

describe('選手の同時指定', () => {
  it('権限と選手を同時に変え，null なら未設定に戻す', async () => {
    const player = await createPlayer();
    expect(await change(masterA, editor, 'master', { player })).toBeNull();
    expect((await members())[editor.id]).toEqual({ role: 'master', player_id: player });

    // 自分の選手は，master を降りるのと同時でも変えられる
    expect(await change(editor, editor, 'viewer', { player: null })).toBeNull();
    expect((await members())[editor.id]).toEqual({ role: 'viewer', player_id: null });
  });

  it('選手を指定しなければ，昇格・降格しても結びついた選手は残る', async () => {
    const player = await createPlayer();
    await linkPlayer(masterB, player);
    expect(await change(masterA, masterB, 'editor')).toBeNull();
    expect((await members())[masterB.id]).toEqual({ role: 'editor', player_id: player });
    expect(await change(masterA, masterB, 'master')).toBeNull();
    expect((await members())[masterB.id]).toEqual({ role: 'master', player_id: player });
  });

  it.each<[string, () => Promise<string>, string]>([
    [
      'ほかのメンバーに設定済みの選手',
      async () => {
        const player = await createPlayer();
        await linkPlayer(viewer, player);
        return player;
      },
      'memberships_player_id_key',
    ],
    ['ゲスト', () => createPlayer({ is_guest: true }), 'membership_player_not_selectable'],
    ['存在しない選手', async () => crypto.randomUUID(), 'memberships_player_fkey'],
  ])('%sを指定すると制約で拒否され，権限も変わらない', async (_label, makePlayer, constraint) => {
    const player = await makePlayer();
    expect(await change(masterA, editor, 'master', { player })).toContain(constraint);
    expect((await members())[editor.id]).toEqual({ role: 'editor', player_id: null });
  });
});

describe('同時の変更', () => {
  const ROUNDS = 8;

  it('2 人の master が同時に降格し合っても，片方だけが通り 1 人残る', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      await setMembers([
        [masterA, 'master'],
        [masterB, 'master'],
      ]);
      const results = await Promise.all([change(masterA, masterB, 'editor'), change(masterB, masterA, 'editor')]);
      // 後の変更は，操作者が既に降格されているため拒否される
      expect(results.filter((r) => r === null)).toHaveLength(1);
      expect(results).toContain('member_role_actor_forbidden');
      expect(await masterCount()).toBe(1);
    }
  }, 60000);

  it('全員が同時に降りても，最後の 1 人は拒否されて残る', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      await setMembers([
        [masterA, 'master'],
        [masterB, 'master'],
        [masterC, 'master'],
      ]);
      const results = await Promise.all([masterA, masterB, masterC].map((m) => change(m, m, 'viewer')));
      expect(results.filter((r) => r === null)).toHaveLength(2);
      expect(results).toContain('member_role_last_master');
      expect(await masterCount()).toBe(1);
    }
  }, 60000);

  describe.skipIf(!psqlAvailable)('先の変更が確定する前に後の変更が来たとき', () => {
    /** 確定させずに保持しているトランザクションの psql（途中で落ちたテストの後始末用） */
    const openSessions: ChildProcess[] = [];

    afterEach(() => {
      // 入力を閉じると psql が終わり，確定していない変更は取り消される（確定済みなら何も起きない）
      for (const child of openSessions.splice(0)) child.stdin!.end();
    });

    /** pg_stat_activity を条件で数え，1 件になるまで待つ */
    const waitForSession = (query: string) =>
      expect.poll(() => psql(query), { timeout: 10000, interval: 50 }).toBe('1');

    /**
     * 先の変更をトランザクションの中で行い，release を呼ぶまで確定させない．変更を終えたら戻る。
     * 決まった秒数だけ保持する形にすると，負荷で確認が遅れたときに先に確定して落ちるため，合図で確定させる（Issue #372）。
     */
    async function holdChange(actor: TestUser, target: TestUser, role: string) {
      const name = `role-test-${crypto.randomUUID()}`;
      let child!: ChildProcess;
      const done = new Promise<void>((resolve, reject) => {
        child = execFile(
          'docker',
          ['exec', '-i', DB_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'],
          (error) => (error ? reject(error) : resolve()),
        );
      });
      done.catch(() => {});
      openSessions.push(child);
      child.stdin!.write(`
        SET application_name = '${name}';
        BEGIN;
        SELECT public.change_member_role('${org}', '${actor.id}', '${target.id}', '${role}');
      `);
      await waitForSession(
        `SELECT count(*) FROM pg_stat_activity
         WHERE application_name = '${name}' AND state = 'idle in transaction'
           AND query LIKE 'SELECT public.change_member_role%';`,
      );
      return {
        /** 後の変更が，この変更の確定を待って止まるまで待つ */
        waitUntilBlocking: () =>
          waitForSession(
            `SELECT count(*) FROM pg_stat_activity w
             JOIN pg_stat_activity h ON h.pid = ANY (pg_blocking_pids(w.pid))
             WHERE h.application_name = '${name}';`,
          ),
        /** 確定（または取り消し）し，psql が終わるまで待つ */
        release: (end: 'COMMIT' | 'ROLLBACK' = 'COMMIT') => {
          child.stdin!.end(`${end};\n`);
          return done;
        },
      };
    }

    it('後の変更は確定を待ち，操作者が降格されていれば拒否される（master が 3 人いても）', async () => {
      await setMembers([
        [masterA, 'master'],
        [masterB, 'master'],
        [masterC, 'master'],
      ]);
      const held = await holdChange(masterA, masterB, 'editor');
      const later = change(masterB, masterA, 'editor');
      await held.waitUntilBlocking();
      await held.release();
      expect(await later).toBe('member_role_actor_forbidden');
      expect(await roleOf(masterA)).toBe('master');
      expect(await roleOf(masterB)).toBe('editor');
    });

    it('後から降りる人は，先に降りた人の結果を見て拒否される', async () => {
      const held = await holdChange(masterA, masterA, 'editor');
      const later = change(masterB, masterB, 'editor');
      await held.waitUntilBlocking();
      await held.release();
      expect(await later).toBe('member_role_last_master');
      expect(await masterCount()).toBe(1);
    });

    it('先の変更が取り消されたら，後の変更は通る', async () => {
      const held = await holdChange(masterA, masterA, 'editor');
      const later = change(masterB, masterB, 'editor');
      await held.waitUntilBlocking();
      await held.release('ROLLBACK');
      expect(await later).toBeNull();
      expect(await roleOf(masterA)).toBe('master');
      expect(await roleOf(masterB)).toBe('editor');
    });

    it('権限の変更中も，同じ会の選手の追加は待たされない', async () => {
      const held = await holdChange(masterA, editor, 'viewer');
      // 待たされる作りなら，release より前のここで止まり，DB の制限時間で失敗する
      await createPlayer();
      await held.release();
    });
  });
});

describe('実行権限', () => {
  it.each<[string, () => SupabaseClient]>([
    ['未ログイン', () => anonClient()],
    ['editor', () => userClient(editor)],
    ['master', () => userClient(masterA)],
  ])('%s は PostgREST から直接呼べない', async (_label, client) => {
    const { error } = await client().rpc('change_member_role', {
      p_org_id: org,
      p_actor_id: masterA.id,
      p_user_id: editor.id,
      p_role: 'master',
    });
    expect(error?.code).toBe('42501');
    expect(await roleOf(editor)).toBe('editor');
  });

  it.each<[string, () => TestUser]>([
    ['master', () => masterA],
    ['editor', () => editor],
  ])('%s は memberships の role を直接書き換えられない', async (_label, getUser) => {
    const { data } = await userClient(getUser())
      .from('memberships')
      .update({ role: 'master' })
      .eq('org_id', org)
      .eq('user_id', editor.id)
      .select('user_id');
    expect(data ?? []).toEqual([]);
    expect(await roleOf(editor)).toBe('editor');
  });

  it.skipIf(!psqlAvailable)('EXECUTE は service_role だけにあり，SECURITY INVOKER で search_path は空', () => {
    const sig = 'public.change_member_role(uuid, uuid, uuid, text, boolean, uuid)';
    // 各ロールは PUBLIC への付与も受け継ぐので，anon・authenticated が f なら PUBLIC にも無い
    expect(
      psql(`
        SELECT has_function_privilege('anon', oid, 'EXECUTE'), has_function_privilege('authenticated', oid, 'EXECUTE'),
          has_function_privilege('service_role', oid, 'EXECUTE'), prosecdef, array_to_string(proconfig, ',')
        FROM pg_proc WHERE oid = '${sig}'::regprocedure;
      `),
    ).toBe('f|f|t|f|search_path=""');
  });
});

describe('変更履歴', () => {
  /** API（createAdminClient(audit)）と同じヘッダーを付けたクライアント */
  function auditedBy(actor: TestUser, operationId: string) {
    return serviceClient({ 'x-audit-actor': actor.id, 'x-audit-operation': operationId });
  }

  it('操作した人の操作として残る', async () => {
    const operationId = crypto.randomUUID();
    expect(await change(masterA, editor, 'master', { client: auditedBy(masterA, operationId) })).toBeNull();

    const logs = (await logsOf(org, { table: 'memberships' })).filter((l) => l.operation_id === operationId);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: 'UPDATE',
      actor_type: 'user',
      user_id: masterA.id,
      old_data: { user_id: editor.id, role: 'editor' },
      new_data: { user_id: editor.id, role: 'master' },
    });
  });

  it('拒否された変更は残らない', async () => {
    const operationId = crypto.randomUUID();
    const client = auditedBy(masterA, operationId);
    expect(await change(masterA, serviceAdmin, 'editor', { client })).toBe('member_role_admin_protected');
    const logs = await logsOf(org, { table: 'memberships' });
    expect(logs.filter((l) => l.operation_id === operationId)).toEqual([]);
  });
});

describe('0 人の防止は連鎖削除を妨げない', () => {
  it('master が 1 人だけの会を削除できる', async () => {
    const target = await createOrg('role-cascade');
    extraOrgs.push(target);
    await addMember(masterA.id, target, 'master');

    const { error } = await admin.from('organizations').delete().eq('id', target);

    expect(error).toBeNull();
    expect(await members(target)).toEqual({});
  });

  it('会の唯一の master のアカウントを削除できる（所属も消える）', async () => {
    const target = await createOrg('role-user-cascade');
    extraOrgs.push(target);
    const user = await createTestUser('r-leaving');
    extraUsers.push(user.id);
    await addMember(user.id, target, 'master');

    const { error } = await admin.auth.admin.deleteUser(user.id);

    expect(error).toBeNull();
    expect(await members(target)).toEqual({});
  });
});
