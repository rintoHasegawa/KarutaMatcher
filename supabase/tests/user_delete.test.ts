// @vitest-environment node
/**
 * 退会（auth ユーザーの削除）の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: SPEC_01「updated_by（共通カラム）」「invitations」（Issue #356）。
 *   - 行を更新したり招待を送ったりした利用者も削除でき，行は残って利用者への参照だけが NULL になる
 *   - 参照が NULL になったことは変更履歴（audit_logs）に出ない
 *   - 退会した人が最後に更新した内容も，変更履歴から復元できる
 *   - auth.users を参照する外部キーには必ず ON DELETE が付いている
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
  serviceClient,
  userClient,
  type TestUser,
} from './audit-test-helpers';

type Row = Record<string, unknown>;

/** 利用者を参照する列（match_drafts は会ごとに 1 行なので，会を分けて別のテストで確かめる） */
const REFERENCES = [
  ['players', 'updated_by'],
  ['matches', 'updated_by'],
  ['match_rests', 'updated_by'],
  ['team_matches', 'updated_by'],
  ['attendance_sheets', 'updated_by'],
  ['invitations', 'invited_by'],
] as const;

type RowsByTable = Record<string, Row>;

const orgs: string[] = [];
const userIds: string[] = [];
let stayer: TestUser; // 退会しない master

async function newUser(label: string): Promise<TestUser> {
  const user = await createTestUser(label);
  userIds.push(user.id);
  return user;
}

/** stayer と leaver が master として所属する会を作る（出欠表と招待は master / admin だけが書けるため） */
async function newOrg(label: string, leaver: TestUser): Promise<string> {
  const orgId = await createOrg(label);
  orgs.push(orgId);
  await addMember(stayer.id, orgId, 'master');
  await addMember(leaver.id, orgId, 'master');
  return orgId;
}

async function insertRow(client: SupabaseClient, table: string, values: Row): Promise<Row> {
  const { data, error } = await client.from(table).insert(values).select('*').single();
  expect(error, table).toBeNull();
  return data as Row;
}

/** 利用者本人として，6 テーブルに自分を参照する行を 1 件ずつ作る */
async function insertRowsBy(user: TestUser, orgId: string, matchNo: number): Promise<RowsByTable> {
  const client = userClient(user);
  const common = { org_id: orgId, updated_by: user.id };
  const date = '2026-12-01';
  const players = await insertRow(client, 'players', { ...common, name: `選手${matchNo}`, rank: 'B' });
  const opponent = await insertRow(client, 'players', { ...common, name: `相手${matchNo}` });
  const team = await insertRow(client, 'team_matches', {
    ...common,
    date,
    team1_name: '白チーム',
    team2_name: '赤チーム',
  });
  const matches = await insertRow(client, 'matches', {
    ...common,
    date,
    match_no: matchNo,
    player1_id: players.id,
    player2_id: opponent.id,
    winner_id: players.id,
    card_diff: 5,
    note: 'メモ',
    team_match_id: team.id,
  });
  const rests = await insertRow(client, 'match_rests', {
    ...common,
    date,
    match_no: matchNo,
    player_id: players.id,
  });
  const sheets = await insertRow(client, 'attendance_sheets', {
    ...common,
    source: 'app',
    title: `出欠表${matchNo}`,
  });
  // 招待の token は利用者の JWT では読めない（Issue #370）ので，全列は service role で読む
  const invited = await client
    .from('invitations')
    .insert({
      org_id: orgId,
      email: `invitee-${crypto.randomUUID()}@example.test`,
      role: 'viewer',
      invited_by: user.id,
    })
    .select('id')
    .single();
  expect(invited.error).toBeNull();
  const invitations = (await getRow('invitations', invited.data!.id))!;
  expect(invitations.token).toBeTruthy();
  return {
    players,
    matches,
    match_rests: rests,
    team_matches: team,
    attendance_sheets: sheets,
    invitations,
  };
}

async function getRow(table: string, id: unknown): Promise<Row | null> {
  const { data, error } = await admin.from(table).select('*').eq('id', id as string).maybeSingle();
  expect(error, table).toBeNull();
  return data;
}

async function withdraw(user: TestUser): Promise<void> {
  const { error } = await admin.auth.admin.deleteUser(user.id);
  expect(error).toBeNull();
  const { data } = await admin.auth.admin.getUserById(user.id);
  expect(data.user).toBeNull();
}

beforeAll(async () => {
  stayer = await newUser('ud-stayer');
}, 60000);

afterAll(async () => {
  await cleanupOrgs(orgs);
  await deleteUsers(userIds);
}, 60000);

describe('行を更新し招待を送った利用者の退会', () => {
  let orgId = '';
  let leaver: TestUser;
  let leaverRows: RowsByTable;
  let stayerRows: RowsByTable;
  let logIdsBefore: string[];

  /** memberships の削除は退会の記録として残るため除く */
  async function logIds(): Promise<string[]> {
    return (await logsOf(orgId)).filter((l) => l.table_name !== 'memberships').map((l) => l.id);
  }

  beforeAll(async () => {
    leaver = await newUser('ud-leaver');
    orgId = await newOrg('user-delete', leaver);
    leaverRows = await insertRowsBy(leaver, orgId, 1);
    stayerRows = await insertRowsBy(stayer, orgId, 2);
    for (const [table, column] of REFERENCES) {
      expect(leaverRows[table][column], table).toBe(leaver.id);
      expect(stayerRows[table][column], table).toBe(stayer.id);
    }
    logIdsBefore = await logIds();
    await withdraw(leaver);
  }, 60000);

  it.each(REFERENCES)('%s の行は残り，%s だけが NULL になる', async (table, column) => {
    expect(await getRow(table, leaverRows[table].id)).toEqual({ ...leaverRows[table], [column]: null });
  });

  it.each(REFERENCES)('%s の，別の利用者を指す %s は変わらない', async (table) => {
    expect(await getRow(table, stayerRows[table].id)).toEqual(stayerRows[table]);
  });

  it('参照が NULL になったことは変更履歴に出ない', async () => {
    // 選手 4・対戦 2・休み 2・団体戦 2・出欠表 2 の作成（招待は記録の対象外）
    expect(logIdsBefore).toHaveLength(12);
    expect(await logIds()).toEqual(logIdsBefore);
  });
});

it('対戦決定の下書きを最後に更新した利用者も退会でき，下書きは残って updated_by だけが NULL になる', async () => {
  const leaver = await newUser('ud-draft');
  const orgId = await newOrg('user-delete-draft', leaver);
  const draft = await insertRow(userClient(leaver), 'match_drafts', {
    org_id: orgId,
    version: 1,
    date: '2026-12-01',
    state: { note: '下書き' },
    updated_by: leaver.id,
  });

  await withdraw(leaver);

  const { data, error } = await admin.from('match_drafts').select('*').eq('org_id', orgId).single();
  expect(error).toBeNull();
  expect(data).toEqual({ ...draft, updated_by: null });
});

describe('退会した人が最後に更新した内容の復元', () => {
  /** 操作を選んで戻す（確認画面 → 実行） */
  async function restoreOperation(orgId: string, operationId: string): Promise<void> {
    const args = {
      p_org_id: orgId,
      p_mode: 'operation',
      p_operation_id: operationId,
      p_operation_user_id: stayer.id,
    };
    const client = userClient(stayer);
    const preview = await client.rpc('restore_audit_changes', { ...args, p_dry_run: true });
    expect(preview.error).toBeNull();
    const run = await client.rpc('restore_audit_changes', {
      ...args,
      p_dry_run: false,
      p_expected_max_seq: preview.data.max_seq,
    });
    expect(run.error).toBeNull();
    expect(run.data).toMatchObject({ applied: true, applied_count: 1 });
  }

  it.each([
    [
      '別の人の変更を戻す',
      (operationId: string, id: string) =>
        opClient(stayer, operationId)
          .from('players')
          .update({ name: '変更後', updated_by: stayer.id })
          .eq('id', id),
    ],
    [
      '別の人の削除を戻す',
      // 選手の物理削除の権限は利用者に無いので，stayer を操作者とするサーバーの処理として消す
      (operationId: string, id: string) =>
        serviceClient({ 'x-audit-actor': stayer.id, 'x-audit-operation': operationId })
          .from('players')
          .delete()
          .eq('id', id),
    ],
  ])('%s と，外部キー違反にならず元の内容に戻り，updated_by は復元した人になる', async (_label, change) => {
    const leaver = await newUser('ud-restore');
    const orgId = await newOrg('user-delete-restore', leaver);
    const original = await insertRow(userClient(leaver), 'players', {
      org_id: orgId,
      name: '元の名前',
      rank: 'C',
      updated_by: leaver.id,
    });
    const operationId = crypto.randomUUID();
    expect((await change(operationId, original.id as string)).error).toBeNull();

    await withdraw(leaver);

    // 前提: 戻す先の履歴には，もう居ない利用者の ID が残っている
    const last = (await logsOf(orgId, { table: 'players' })).at(-1)!;
    expect(last.operation_id).toBe(operationId);
    expect(last.old_data!.updated_by).toBe(leaver.id);

    await restoreOperation(orgId, operationId);
    expect(await getRow('players', original.id)).toEqual({ ...original, updated_by: stayer.id });
  });
});

it.skipIf(!psqlAvailable)('auth.users を参照する public の外部キーには，すべて ON DELETE が付いている', () => {
  // confdeltype: a = NO ACTION（指定なし），r = RESTRICT．どちらも参照する行が残っていると退会が失敗する
  const rows = psql(`
    SELECT conrelid::regclass || '.' || conname || ' ' || confdeltype::text
    FROM pg_constraint
    WHERE contype = 'f'
      AND connamespace = 'public'::regnamespace
      AND confrelid = 'auth.users'::regclass
    ORDER BY 1;
  `).split('\n');
  // クエリが何も拾わずに通ってしまうのを防ぐ
  expect(rows).toContain('players.players_updated_by_fkey n');
  expect(rows.filter((r) => / [ar]$/.test(r))).toEqual([]);
});
