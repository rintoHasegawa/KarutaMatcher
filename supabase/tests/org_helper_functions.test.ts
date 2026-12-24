// @vitest-environment node
/**
 * 所属判定ヘルパー（is_org_member / current_user_role_in）と，それを使う RLS ポリシーの統合テスト
 * （ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: SPEC_02「マルチテナント（多対多）と「アクティブなかるた会」」の RLS ヘルパーの項，Issue #267。
 *   - 2 関数は SECURITY DEFINER で，search_path は空に固定されている
 *   - EXECUTE は authenticated と service_role だけ．PUBLIC・anon には無い
 *   - 2 関数を使う RLS ポリシーは対象ロールが authenticated に限られる
 *   - 未ログイン（anon）のリクエストは権限エラーではなく 0 行になり，書き込みは RLS 違反で拒否される
 *     （invitations は anon の SELECT の権限も外しているので権限エラーになる）
 *   - ログイン済みの利用者は従来どおり（メンバーは読める・ロールに応じて書ける・非メンバーは読めない）
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 * psql による検証は docker が使えないときだけスキップする。
 * ポリシーの対象ロールは，想定したポリシーの存在をテーブルごとに確かめたうえで，
 * public スキーマで 2 関数を使うポリシーすべてを（テーブルを列挙せずに）検査する（Issue #285．
 * 後から足したテーブルでの付け忘れも検出するため）。共有のローカル DB に別ブランチのマイグレーションが
 * 当たっていても，そのブランチが規則を守っていれば結果は変わらない（CI はこのブランチのマイグレーションだけで DB を作る）。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  anonClient,
  cleanupOrgs,
  createOrg,
  createTestUser,
  deleteUsers,
  psql,
  psqlAvailable,
  userClient,
  type TestUser,
} from './audit-test-helpers';

const DATE = '2026-12-18';

/** 2 関数を使う RLS ポリシーを持つテーブル */
const ORG_TABLES = [
  'organizations',
  'memberships',
  'grade_templates',
  'grade_options',
  'players',
  'matches',
  'match_rests',
  'team_matches',
  'audit_logs',
  'invitations',
] as const;

/**
 * 会のメンバーなら誰でも読め，anon は 0 行になるテーブル．
 * invitations を読めるのは admin / master だけで，anon は権限エラーになる（Issue #370）．
 * ロールごとの読み取りは invitations_rls.test.ts で確かめる
 */
const MEMBER_READABLE_TABLES = ORG_TABLES.filter((table) => table !== 'invitations');

/**
 * 出欠のテーブル（Issue #285）．テーブル権限が authenticated・service_role にだけ付くため，
 * anon はポリシーより前にテーブル権限で拒否される（anon の 0 行の検査の対象外）
 */
const ATTENDANCE_TABLES = ['attendance_sheets', 'attendance_choices', 'attendance_responses'] as const;

/** 2 関数を使う RLS ポリシー（テーブル → ポリシー名．計 42 件）．すべて TO authenticated であること */
const HELPER_POLICIES: Record<(typeof ORG_TABLES)[number] | (typeof ATTENDANCE_TABLES)[number], string[]> = {
  organizations: ['org_select', 'org_update'],
  memberships: ['memberships_select'],
  grade_templates: ['grade_templates_select', 'grade_templates_insert', 'grade_templates_update', 'grade_templates_delete'],
  grade_options: ['grade_options_select', 'grade_options_insert', 'grade_options_update', 'grade_options_delete'],
  players: ['players_select', 'players_insert', 'players_update', 'players_delete'],
  matches: ['matches_select', 'matches_insert', 'matches_update', 'matches_delete'],
  match_rests: ['match_rests_select', 'match_rests_insert', 'match_rests_update', 'match_rests_delete'],
  team_matches: ['team_matches_select', 'team_matches_insert', 'team_matches_update', 'team_matches_delete'],
  audit_logs: ['audit_logs_select'],
  invitations: ['invitations_select', 'invitations_insert'],
  attendance_sheets: [
    'attendance_sheets_select',
    'attendance_sheets_insert',
    'attendance_sheets_update',
    'attendance_sheets_delete',
  ],
  attendance_choices: [
    'attendance_choices_select',
    'attendance_choices_insert',
    'attendance_choices_update',
    'attendance_choices_delete',
  ],
  attendance_responses: [
    'attendance_responses_select',
    'attendance_responses_insert',
    'attendance_responses_update',
    'attendance_responses_delete',
  ],
};

const FUNCTIONS = ['public.is_org_member(uuid)', 'public.current_user_role_in(uuid)'] as const;

let orgA = '';
let orgB = '';
let master: TestUser; // orgA の master
let editor: TestUser; // orgA の editor
let viewer: TestUser; // orgA の viewer
let outsider: TestUser; // orgB の master．orgA には所属しない
let playerIds: string[] = [];

/** psql の出力から `key=value` 形式の行を取り出す（BEGIN 等のコマンドタグを読み飛ばす） */
function pickLines(out: string, key: string): string[] {
  return out
    .split('\n')
    .filter((line) => line.startsWith(`${key}=`))
    .map((line) => line.slice(key.length + 1));
}

beforeAll(async () => {
  orgA = await createOrg('helper-a');
  orgB = await createOrg('helper-b');
  [master, editor, viewer, outsider] = await Promise.all([
    createTestUser('helper-master'),
    createTestUser('helper-editor'),
    createTestUser('helper-viewer'),
    createTestUser('helper-outsider'),
  ]);
  await addMember(master.id, orgA, 'master');
  await addMember(editor.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(outsider.id, orgB, 'master');

  // orgA の各テーブルに 1 行以上用意する（anon で 0 行になることが「行が無いから」ではないようにする）
  const { data: tpl, error: tplError } = await admin
    .from('grade_templates')
    .insert({ org_id: orgA, name: 'helper-tpl' })
    .select('id')
    .single();
  expect(tplError).toBeNull();
  const { error: optError } = await admin
    .from('grade_options')
    .insert({ template_id: tpl!.id, label: 'A', sort_order: 0 });
  expect(optError).toBeNull();

  const { data: players, error: playersError } = await admin
    .from('players')
    .insert([0, 1, 2].map((i) => ({ org_id: orgA, name: `helper-player-${i}` })))
    .select('id');
  expect(playersError).toBeNull();
  playerIds = (players ?? []).map((p) => p.id as string);

  const { data: team, error: teamError } = await admin
    .from('team_matches')
    .insert({ org_id: orgA, date: DATE, team1_name: '東', team2_name: '西' })
    .select('id')
    .single();
  expect(teamError).toBeNull();
  const { error: matchError } = await admin.from('matches').insert({
    org_id: orgA,
    date: DATE,
    match_no: 1,
    player1_id: playerIds[0],
    player2_id: playerIds[1],
    team_match_id: team!.id,
  });
  expect(matchError).toBeNull();
  const { error: restError } = await admin
    .from('match_rests')
    .insert({ org_id: orgA, date: DATE, match_no: 1, player_id: playerIds[2] });
  expect(restError).toBeNull();
  const { error: invError } = await admin
    .from('invitations')
    .insert({ org_id: orgA, email: `helper-invite-${crypto.randomUUID()}@example.test`, invited_by: master.id });
  expect(invError).toBeNull();
}, 60000);

afterAll(async () => {
  await cleanupOrgs([orgA, orgB]);
  await deleteUsers([master, editor, viewer, outsider].filter(Boolean).map((u) => u.id));
}, 60000);

// ------------------------------------------------------------
// 関数の属性と権限（DB で直接確認）
// ------------------------------------------------------------

describe.skipIf(!psqlAvailable)('所属判定ヘルパー: 関数の属性と権限', () => {
  it.each(FUNCTIONS)('%s は SECURITY DEFINER で search_path が空に固定されている', (fn) => {
    const out = psql(`
      SELECT 'secdef=' || p.prosecdef,
             'config=' || coalesce(array_to_string(p.proconfig, ','), '')
      FROM pg_proc p
      WHERE p.oid = '${fn}'::regprocedure;
    `);
    const [secdef, config] = out.split('|');
    expect(secdef).toBe('secdef=true');
    // proconfig は `search_path=""` の形で保存される（SET search_path = '' と同じ）
    expect(config).toMatch(/^config=search_path=(""|)$/);
  });

  it.each(FUNCTIONS)('%s の EXECUTE は authenticated・service_role だけに付き，anon・PUBLIC には無い', (fn) => {
    const out = psql(`
      SELECT 'priv=' || r || ':' || has_function_privilege(r, '${fn}'::regprocedure, 'EXECUTE')
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
      ORDER BY r;
      SELECT 'public_grants=' || count(*)
      FROM pg_proc p, aclexplode(p.proacl) a
      WHERE p.oid = '${fn}'::regprocedure
        AND a.grantee = 0
        AND a.privilege_type = 'EXECUTE';
      SELECT 'acl_null=' || (proacl IS NULL) FROM pg_proc WHERE oid = '${fn}'::regprocedure;
    `);
    expect(pickLines(out, 'priv')).toEqual(['anon:false', 'authenticated:true', 'service_role:true']);
    // proacl が NULL（既定の権限＝PUBLIC に EXECUTE）ではなく，PUBLIC への付与も無い
    expect(pickLines(out, 'acl_null')).toEqual(['false']);
    expect(pickLines(out, 'public_grants')).toEqual(['0']);
  });

  it('anon が SQL で直接呼ぶと権限エラーになる', () => {
    for (const fn of ['is_org_member', 'current_user_role_in']) {
      expect(() =>
        psql(`
          BEGIN;
          SET LOCAL ROLE anon;
          SELECT public.${fn}('${orgA}'::uuid);
          ROLLBACK;
        `),
      ).toThrow(/permission denied for function/);
    }
  });

  it('呼び出し側の search_path に左右されない（search_path を空にしても所属を判定できる）', () => {
    const claims = JSON.stringify({ sub: viewer.id, role: 'authenticated' });
    const out = psql(`
      BEGIN;
      SET LOCAL ROLE authenticated;
      SELECT set_config('request.jwt.claims', '${claims}', true);
      SET LOCAL search_path = '';
      SELECT 'member=' || public.is_org_member('${orgA}'::uuid);
      SELECT 'role=' || coalesce(public.current_user_role_in('${orgA}'::uuid), 'null');
      SELECT 'other_member=' || public.is_org_member('${orgB}'::uuid);
      ROLLBACK;
    `);
    expect(pickLines(out, 'member')).toEqual(['true']);
    expect(pickLines(out, 'role')).toEqual(['viewer']);
    expect(pickLines(out, 'other_member')).toEqual(['false']);
  });
});

// ------------------------------------------------------------
// RLS ポリシーの対象ロール
// ------------------------------------------------------------

describe.skipIf(!psqlAvailable)('所属判定ヘルパーを使う RLS ポリシーの対象ロール', () => {
  /** public スキーマのポリシーを，2 関数を使うかどうかと合わせて取り出す（table を省くと全テーブル） */
  function policiesOf(table?: string): { table: string; name: string; roles: string; usesHelper: boolean }[] {
    const tableFilter = table ? `AND tablename = '${table}'` : '';
    const out = psql(`
      SELECT tablename || '|' || policyname || '|' || roles::text || '|' ||
             (coalesce(qual, '') || ' ' || coalesce(with_check, '')
                ~ '(is_org_member|current_user_role_in)\\(')
      FROM pg_policies
      WHERE schemaname = 'public' ${tableFilter}
      ORDER BY tablename, policyname;
    `);
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [tableName, name, roles, uses] = line.split('|');
        return { table: tableName, name, roles, usesHelper: uses === 'true' };
      });
  }

  it('public スキーマで 2 関数を使うポリシーは，テーブルを問わずすべて TO authenticated', () => {
    const helperPolicies = policiesOf().filter((p) => p.usesHelper);
    // 検査が空振りしていない（正規表現や pg_policies の読み方が壊れても通らないように）
    expect(helperPolicies.length).toBeGreaterThanOrEqual(Object.values(HELPER_POLICIES).flat().length);
    const violations = helperPolicies.filter((p) => p.roles !== '{authenticated}').map((p) => `${p.table}.${p.name} ${p.roles}`);
    expect(violations).toEqual([]);
  });

  it.each([...ORG_TABLES, ...ATTENDANCE_TABLES])('%s: 2 関数を使うポリシーがそろって存在し，すべて TO authenticated', (table) => {
    const policies = policiesOf(table);
    const helperPolicies = policies.filter((p) => p.usesHelper);

    // 想定したポリシーが 2 関数を使う形で存在する
    expect(helperPolicies.map((p) => p.name).sort()).toEqual(expect.arrayContaining([...HELPER_POLICIES[table]].sort()));
    // 2 関数を使うポリシーはすべて（後から足されたものも含めて）authenticated に限られる
    for (const p of helperPolicies) {
      expect(p.roles, `${table}.${p.name}`).toBe('{authenticated}');
    }
  });
});

// ------------------------------------------------------------
// 未ログイン（anon）のリクエスト
// ------------------------------------------------------------

describe('未ログイン（anon）のリクエスト', () => {
  it('前提: 対象の会には各テーブルに行がある（service role で確認）', async () => {
    for (const table of ORG_TABLES) {
      const column = table === 'organizations' ? 'id' : 'org_id';
      const { count, error } = await admin
        .from(table)
        .select('*', { count: 'exact', head: true })
        .eq(column, orgA);
      expect(error, table).toBeNull();
      expect(count, table).toBeGreaterThan(0);
    }
  });

  it.each(MEMBER_READABLE_TABLES)('%s の SELECT は権限エラーにならず 0 行になる', async (table) => {
    const { data, error } = await anonClient().from(table).select('*');
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it('players の INSERT は RLS 違反で拒否され，行は作られない', async () => {
    const name = `helper-anon-${crypto.randomUUID()}`;
    const { error } = await anonClient().from('players').insert({ org_id: orgA, name });
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
    expect(error!.message).toMatch(/row-level security/);

    const { data } = await admin.from('players').select('id').eq('name', name);
    expect(data).toEqual([]);
  });

  it('memberships の INSERT（未所属の会への参加）は拒否される', async () => {
    const { error } = await anonClient()
      .from('memberships')
      .insert({ user_id: outsider.id, org_id: orgA, role: 'master' });
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');

    const { data } = await admin.from('memberships').select('id').eq('user_id', outsider.id).eq('org_id', orgA);
    expect(data).toEqual([]);
  });

  it('organizations の UPDATE・players の DELETE は権限エラーにならず，何も変わらない', async () => {
    const { data: before } = await admin.from('organizations').select('name').eq('id', orgA).single();

    const update = await anonClient().from('organizations').update({ name: 'hacked' }).eq('id', orgA).select('id');
    expect(update.error).toBeNull();
    expect(update.data).toEqual([]);

    const del = await anonClient().from('players').delete().eq('org_id', orgA).select('id');
    expect(del.error).toBeNull();
    expect(del.data).toEqual([]);

    const { data: after } = await admin.from('organizations').select('name').eq('id', orgA).single();
    expect(after!.name).toBe(before!.name);
    const { count } = await admin.from('players').select('id', { count: 'exact', head: true }).eq('org_id', orgA);
    expect(count).toBe(playerIds.length);
  });

  it.each(['is_org_member', 'current_user_role_in'])('RPC で %s を呼ぶと権限エラーになる', async (fn) => {
    const { data, error } = await anonClient().rpc(fn, { target: orgA });
    expect(data).toBeNull();
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });
});

// ------------------------------------------------------------
// ログイン済みの利用者（従来どおり）
// ------------------------------------------------------------

describe('ログイン済みの利用者（authenticated）は従来どおり', () => {
  it('RPC で所属とロールを判定できる（所属する会は true・ロール，所属しない会は false・null）', async () => {
    const client = userClient(viewer);
    expect((await client.rpc('is_org_member', { target: orgA })).data).toBe(true);
    expect((await client.rpc('current_user_role_in', { target: orgA })).data).toBe('viewer');
    expect((await client.rpc('is_org_member', { target: orgB })).data).toBe(false);
    const other = await client.rpc('current_user_role_in', { target: orgB });
    expect(other.error).toBeNull();
    expect(other.data).toBeNull();
  });

  it('service_role も RPC で呼べる（EXECUTE が残っている）', async () => {
    const { data, error } = await admin.rpc('is_org_member', { target: orgA });
    expect(error).toBeNull();
    expect(data).toBe(false); // service role には auth.uid() が無い
  });

  it.each(MEMBER_READABLE_TABLES)('viewer は所属する会の %s を読める', async (table) => {
    const column = table === 'organizations' ? 'id' : 'org_id';
    const { data, error } = await userClient(viewer).from(table).select(column).eq(column, orgA);
    expect(error).toBeNull();
    expect((data ?? []).length).toBeGreaterThan(0);
  });

  it.each(ORG_TABLES)('非メンバーは他の会の %s を読めない（0 行）', async (table) => {
    const column = table === 'organizations' ? 'id' : 'org_id';
    const { data, error } = await userClient(outsider).from(table).select(column).eq(column, orgA);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it('editor は選手を登録でき，viewer は RLS 違反で拒否される', async () => {
    const ok = await userClient(editor)
      .from('players')
      .insert({ org_id: orgA, name: `helper-editor-${crypto.randomUUID()}` })
      .select('id')
      .single();
    expect(ok.error).toBeNull();
    expect(ok.data?.id).toBeTruthy();

    const ng = await userClient(viewer).from('players').insert({ org_id: orgA, name: 'helper-viewer-player' });
    expect(ng.error).not.toBeNull();
    expect(ng.error!.code).toBe('42501');

    await admin.from('players').delete().eq('id', ok.data!.id);
  });

  it('非メンバーは他の会に選手を登録できない', async () => {
    const { error } = await userClient(outsider).from('players').insert({ org_id: orgA, name: 'helper-outsider-player' });
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });

  it('かるた会の設定変更（organizations の UPDATE）は master だけが反映でき，editor は 0 行', async () => {
    const newName = `helper-renamed-${crypto.randomUUID().slice(0, 8)}`;
    const byEditor = await userClient(editor).from('organizations').update({ name: 'by-editor' }).eq('id', orgA).select('id');
    expect(byEditor.error).toBeNull();
    expect(byEditor.data).toEqual([]);

    const byMaster = await userClient(master).from('organizations').update({ name: newName }).eq('id', orgA).select('id');
    expect(byMaster.error).toBeNull();
    expect(byMaster.data).toEqual([{ id: orgA }]);

    const { data } = await admin.from('organizations').select('name').eq('id', orgA).single();
    expect(data!.name).toBe(newName);
  });

  it('メンバーは自分の所属行を読め，同じ会の他のメンバーも読める', async () => {
    const { data, error } = await userClient(viewer).from('memberships').select('user_id').eq('org_id', orgA);
    expect(error).toBeNull();
    const ids = (data ?? []).map((r) => r.user_id);
    expect(ids).toEqual(expect.arrayContaining([master.id, editor.id, viewer.id]));
    expect(ids).not.toContain(outsider.id);
  });
});
