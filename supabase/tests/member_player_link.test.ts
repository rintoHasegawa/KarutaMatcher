// @vitest-environment node
/**
 * ログインユーザーと選手の結びつけ（memberships.player_id）の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: SPEC_02「ログインユーザーと選手の結びつけ」（Issue #253）。
 * 対象: supabase/migrations/20261222141330_member_player_link.sql の制約・トリガー・関数の権限
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  cleanupOrgs,
  createOrg,
  createTestUser,
  deleteUsers,
  logsOf,
  opClient,
  psql,
  psqlAvailable,
  userClient,
  type TestUser,
} from './audit-test-helpers';

let orgA = '';
let orgB = '';
let master: TestUser;
let editor: TestUser;
let viewer: TestUser;
let newcomer: TestUser; // どの会にも所属しない（所属の追加の検証用）

beforeAll(async () => {
  orgA = await createOrg('link-a');
  orgB = await createOrg('link-b');
  [master, editor, viewer, newcomer] = await Promise.all([
    createTestUser('l-master'),
    createTestUser('l-editor'),
    createTestUser('l-viewer'),
    createTestUser('l-newcomer'),
  ]);
  await addMember(master.id, orgA, 'master');
  await addMember(editor.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
}, 60000);

afterAll(async () => {
  await cleanupOrgs([orgA, orgB].filter(Boolean));
  await deleteUsers([master, editor, viewer, newcomer].filter(Boolean).map((u) => u.id));
}, 60000);

beforeEach(async () => {
  const { error } = await admin.from('memberships').update({ player_id: null }).eq('org_id', orgA);
  expect(error).toBeNull();
});

async function createPlayer(orgId: string, values: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await admin
    .from('players')
    .insert({ org_id: orgId, name: `選手-${crypto.randomUUID().slice(0, 6)}`, ...values })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

/** 正規の経路（service role の API）と同じ立場で orgA のメンバーと結びつける */
async function link(user: TestUser, playerId: string) {
  const { error } = await admin
    .from('memberships')
    .update({ player_id: playerId })
    .eq('user_id', user.id)
    .eq('org_id', orgA);
  return error;
}

/** orgA での所属（行が無ければ null） */
async function membership(user: TestUser) {
  const { data, error } = await admin
    .from('memberships')
    .select('role, player_id')
    .eq('user_id', user.id)
    .eq('org_id', orgA)
    .maybeSingle();
  expect(error).toBeNull();
  return data;
}

describe('結びつけられる選手の制約', () => {
  it('同じ会の選手と結びつけられる（非アクティブも可）', async () => {
    const player = await createPlayer(orgA, { is_active: false });
    expect(await link(editor, player)).toBeNull();
    expect((await membership(editor))?.player_id).toBe(player);
  });

  it('1 人の選手に結びつくアカウントは 1 つだけ', async () => {
    const player = await createPlayer(orgA);
    expect(await link(editor, player)).toBeNull();
    const error = await link(viewer, player);
    expect(error?.code).toBe('23505');
    // API はこの制約名で 409 と判定する
    expect(error?.message).toContain('memberships_player_id_key');
    expect((await membership(viewer))?.player_id).toBeNull();
  });

  it.each([
    ['別の会の選手', () => createPlayer(orgB), '23503', 'memberships_player_fkey'],
    ['存在しない選手', async () => crypto.randomUUID(), '23503', 'memberships_player_fkey'],
    ['ゲスト', () => createPlayer(orgA, { is_guest: true }), '23514', 'membership_player_not_selectable'],
    [
      '削除済みの選手',
      () => createPlayer(orgA, { deleted_at: new Date().toISOString() }),
      '23514',
      'membership_player_not_selectable',
    ],
  ])('%sとは結びつけられない（既存の所属の更新・所属の追加とも）', async (_label, makePlayer, code, message) => {
    const player = await makePlayer();
    const insert = await admin
      .from('memberships')
      .insert({ user_id: newcomer.id, org_id: orgA, role: 'editor', player_id: player });

    for (const error of [await link(editor, player), insert.error]) {
      expect(error?.code).toBe(code);
      expect(error?.message).toContain(message);
    }
    expect((await membership(editor))?.player_id).toBeNull();
    expect(await membership(newcomer)).toBeNull();
  });
});

describe('選手が使えなくなったら未設定に戻す（所属は残る）', () => {
  it.each([
    ['ソフトデリート', { deleted_at: '2026-12-22T00:00:00Z' }],
    ['ゲスト化', { is_guest: true }],
  ])('editor が選手を%sすると未設定に戻り，同じ操作として変更履歴に残る', async (_label, patch) => {
    const player = await createPlayer(orgA);
    const other = await createPlayer(orgA);
    expect(await link(viewer, player)).toBeNull();
    expect(await link(master, other)).toBeNull();

    const operationId = crypto.randomUUID();
    const { error } = await opClient(editor, operationId).from('players').update(patch).eq('id', player);
    expect(error).toBeNull();

    expect(await membership(viewer)).toEqual({ role: 'viewer', player_id: null });
    // 他のメンバーの結びつきには触れない
    expect((await membership(master))?.player_id).toBe(other);
    const logs = (await logsOf(orgA, { table: 'memberships' })).filter((l) => l.operation_id === operationId);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: 'UPDATE',
      user_id: editor.id,
      old_data: { player_id: player },
      new_data: { player_id: null },
    });
  });

  it('名前・アクティブの変更では結びつきは残る', async () => {
    const player = await createPlayer(orgA);
    expect(await link(viewer, player)).toBeNull();
    const { data } = await userClient(editor)
      .from('players')
      .update({ name: '改名', is_active: false })
      .eq('id', player)
      .select('name');
    expect(data).toEqual([{ name: '改名' }]);
    expect((await membership(viewer))?.player_id).toBe(player);
  });

  it('選手の行を物理削除しても所属は残り，未設定に戻る', async () => {
    const player = await createPlayer(orgA);
    expect(await link(viewer, player)).toBeNull();
    const { error } = await admin.from('players').delete().eq('id', player);
    expect(error).toBeNull();
    expect(await membership(viewer)).toEqual({ role: 'viewer', player_id: null });
  });

  it('選手の追加を変更履歴から取り消しても所属は残り，未設定に戻る', async () => {
    const operationId = crypto.randomUUID();
    const { data: player, error: insertError } = await opClient(master, operationId)
      .from('players')
      .insert({ org_id: orgA, name: '取り消す選手' })
      .select('id')
      .single();
    expect(insertError).toBeNull();
    expect(await link(viewer, player!.id)).toBeNull();

    const args = {
      p_org_id: orgA,
      p_mode: 'operation',
      p_operation_id: operationId,
      p_operation_user_id: master.id,
    };
    const preview = await userClient(master).rpc('restore_audit_changes', { ...args, p_dry_run: true });
    expect(preview.error).toBeNull();
    const run = await userClient(master).rpc('restore_audit_changes', {
      ...args,
      p_dry_run: false,
      p_expected_max_seq: preview.data.max_seq,
    });
    expect(run.error).toBeNull();

    const { data: rest } = await admin.from('players').select('id').eq('id', player!.id);
    expect(rest).toEqual([]);
    expect(await membership(viewer)).toEqual({ role: 'viewer', player_id: null });
  });
});

describe('権限', () => {
  it.each([
    ['viewer', () => viewer],
    ['editor', () => editor],
    ['master', () => master],
  ])('%s は PostgREST から自分の player_id を直接変えられない', async (_label, getUser) => {
    const user = getUser();
    const { data } = await userClient(user)
      .from('memberships')
      .update({ player_id: await createPlayer(orgA) })
      .eq('org_id', orgA)
      .eq('user_id', user.id)
      .select('user_id');
    expect(data ?? []).toEqual([]);
    expect((await membership(user))?.player_id).toBeNull();
  });

  it.skipIf(!psqlAvailable)('トリガー関数の EXECUTE 権限は，どのロールにも PUBLIC にも無い', () => {
    const out = psql(`
      SELECT p.proname || ':' || r.role || ':' || has_function_privilege(r.role, p.oid, 'EXECUTE')
      FROM pg_proc p, (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role)
      WHERE p.oid IN ('public.memberships_check_player()'::regprocedure, 'public.players_unlink_member()'::regprocedure)
      ORDER BY 1;
    `);
    // 各ロールは PUBLIC への付与も受け継ぐので，全部 false なら PUBLIC にも無い
    expect(out.split('\n')).toEqual([
      'memberships_check_player:anon:false',
      'memberships_check_player:authenticated:false',
      'memberships_check_player:service_role:false',
      'players_unlink_member:anon:false',
      'players_unlink_member:authenticated:false',
      'players_unlink_member:service_role:false',
    ]);
  });
});
