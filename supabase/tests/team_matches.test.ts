// @vitest-environment node
/**
 * 団体戦（team_matches・matches.team_match_id）の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: Issue #207（団体戦対応）．
 *   - RLS: 閲覧は全メンバー，作成・変更・削除は editor 以上．他の会の団体戦は見えない・変えられない
 *   - (team_match_id, org_id, date) の複合外部キー: 他の会・別の日の団体戦を指せない
 *   - 団体戦を削除するとペアは個人戦として残る（team_match_id が NULL）
 *   - チーム名は 1〜50 文字
 *   - 監査ログに記録され，master 以上が操作単位・日時指定で復元できる
 *
 * 前提: `supabase start` でローカルスタックが起動し，20261217000000_team_matches.sql が適用済みであること。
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
  userClient,
  type TestUser,
} from './audit-test-helpers';

const DATE = '2026-12-10';
const OTHER_DATE = '2026-12-11';

let orgA = '';
let orgB = '';
const orgs: string[] = [];

let master: TestUser;
let editor: TestUser;
let viewer: TestUser;
let outsider: TestUser; // orgB の editor．orgA には所属しない

/** orgA の選手 4 人 */
let players: string[] = [];

beforeAll(async () => {
  orgA = await createOrg('team-a');
  orgB = await createOrg('team-b');
  orgs.push(orgA, orgB);
  [master, editor, viewer, outsider] = await Promise.all([
    createTestUser('t-master'),
    createTestUser('t-editor'),
    createTestUser('t-viewer'),
    createTestUser('t-outsider'),
  ]);
  await addMember(master.id, orgA, 'master');
  await addMember(editor.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(outsider.id, orgB, 'editor');
  players = await createPlayers(orgA, 4);
}, 60000);

afterAll(async () => {
  await cleanupOrgs(orgs);
  await deleteUsers([master, editor, viewer, outsider].filter(Boolean).map((u) => u.id));
}, 60000);

async function createPlayers(orgId: string, n: number): Promise<string[]> {
  const { data, error } = await admin
    .from('players')
    .insert(Array.from({ length: n }, (_, i) => ({ org_id: orgId, name: `団体戦選手${i}-${crypto.randomUUID().slice(0, 6)}` })))
    .select('id');
  expect(error).toBeNull();
  return (data ?? []).map((r) => r.id as string);
}

async function createTeam(
  client: SupabaseClient,
  orgId: string,
  values: Record<string, unknown> = {},
): Promise<{ id: string | null; error: { code?: string; message: string } | null }> {
  const { data, error } = await client
    .from('team_matches')
    .insert({ org_id: orgId, date: DATE, team1_name: '東京', team2_name: '大阪', ...values })
    .select('id')
    .single();
  return { id: (data?.id as string | undefined) ?? null, error };
}

async function createMatch(
  client: SupabaseClient,
  orgId: string,
  pair: [string, string],
  values: Record<string, unknown> = {},
): Promise<{ id: string | null; error: { code?: string; message: string } | null }> {
  const { data, error } = await client
    .from('matches')
    .insert({ org_id: orgId, date: DATE, match_no: 1, player1_id: pair[0], player2_id: pair[1], ...values })
    .select('id')
    .single();
  return { id: (data?.id as string | undefined) ?? null, error };
}

async function teamMatchIdOf(matchId: string): Promise<string | null> {
  const { data, error } = await admin.from('matches').select('team_match_id').eq('id', matchId).single();
  expect(error).toBeNull();
  return data!.team_match_id as string | null;
}

describe('team_matches の RLS', () => {
  let teamA = '';
  let teamB = '';

  beforeAll(async () => {
    teamA = (await createTeam(admin, orgA)).id!;
    teamB = (await createTeam(admin, orgB, { team1_name: '他の会' })).id!;
  });

  it('メンバー（viewer を含む）は自分の会の団体戦を見られる', async () => {
    for (const user of [viewer, editor, master]) {
      const { data, error } = await userClient(user).from('team_matches').select('id').eq('id', teamA);
      expect(error).toBeNull();
      expect(data).toHaveLength(1);
    }
  });

  it('他の会の団体戦は見えない', async () => {
    const { data, error } = await userClient(outsider).from('team_matches').select('id').eq('id', teamA);
    expect(error).toBeNull();
    expect(data).toEqual([]);
    const { data: own } = await userClient(editor).from('team_matches').select('id').eq('id', teamB);
    expect(own).toEqual([]);
  });

  it('editor は作成・変更・削除できる', async () => {
    const created = await createTeam(userClient(editor), orgA);
    expect(created.error).toBeNull();
    const { data: updated, error: uErr } = await userClient(editor)
      .from('team_matches')
      .update({ team1_name: '京都' })
      .eq('id', created.id!)
      .select('team1_name');
    expect(uErr).toBeNull();
    expect(updated).toEqual([{ team1_name: '京都' }]);
    const { data: deleted, error: dErr } = await userClient(editor)
      .from('team_matches')
      .delete()
      .eq('id', created.id!)
      .select('id');
    expect(dErr).toBeNull();
    expect(deleted).toHaveLength(1);
  });

  it('viewer は作成・変更・削除できない', async () => {
    const created = await createTeam(userClient(viewer), orgA);
    expect(created.error).not.toBeNull();
    expect(created.error!.code).toBe('42501');

    const { data: updated } = await userClient(viewer)
      .from('team_matches')
      .update({ team1_name: '書き換え' })
      .eq('id', teamA)
      .select('id');
    expect(updated ?? []).toEqual([]);
    const { data: deleted } = await userClient(viewer).from('team_matches').delete().eq('id', teamA).select('id');
    expect(deleted ?? []).toEqual([]);

    const { data: row } = await admin.from('team_matches').select('team1_name').eq('id', teamA).single();
    expect(row!.team1_name).toBe('東京');
  });

  it('他の会の editor は変更・削除できず，他の会に作成もできない', async () => {
    const { data: updated } = await userClient(outsider)
      .from('team_matches')
      .update({ team1_name: '乗っ取り' })
      .eq('id', teamA)
      .select('id');
    expect(updated ?? []).toEqual([]);
    const { data: deleted } = await userClient(outsider).from('team_matches').delete().eq('id', teamA).select('id');
    expect(deleted ?? []).toEqual([]);
    const created = await createTeam(userClient(outsider), orgA);
    expect(created.error).not.toBeNull();

    const { data: row } = await admin.from('team_matches').select('id, team1_name').eq('id', teamA).single();
    expect(row).toMatchObject({ id: teamA, team1_name: '東京' });
  });

  it('自分の会の団体戦を他の会へ付け替えられない', async () => {
    const own = (await createTeam(userClient(outsider), orgB)).id!;
    const { error } = await userClient(outsider).from('team_matches').update({ org_id: orgA }).eq('id', own);
    expect(error).not.toBeNull();
    const { data: row } = await admin.from('team_matches').select('org_id').eq('id', own).single();
    expect(row!.org_id).toBe(orgB);
  });
});

describe('チーム名の制約', () => {
  it.each([
    ['空', ''],
    ['空白だけ', '   '],
    ['51 文字', 'あ'.repeat(51)],
  ])('チーム名が%sなら作成できない', async (_label, name) => {
    const { error } = await createTeam(admin, orgA, { team1_name: name });
    expect(error).not.toBeNull();
    expect(error!.code).toBe('23514');
  });

  it('50 文字ちょうどなら作成できる', async () => {
    const { error } = await createTeam(admin, orgA, { team2_name: 'あ'.repeat(50) });
    expect(error).toBeNull();
  });
});

describe('matches.team_match_id の複合外部キー', () => {
  it('同じ会・同じ日の団体戦は指せる', async () => {
    const team = (await createTeam(userClient(editor), orgA)).id!;
    const m = await createMatch(userClient(editor), orgA, [players[0], players[1]], { team_match_id: team });
    expect(m.error).toBeNull();
    expect(await teamMatchIdOf(m.id!)).toBe(team);
  });

  it('他の会の団体戦の ID を入れると外部キー違反（作成・更新とも）', async () => {
    const otherTeam = (await createTeam(admin, orgB)).id!;
    const created = await createMatch(userClient(editor), orgA, [players[0], players[1]], { team_match_id: otherTeam });
    expect(created.error).not.toBeNull();
    expect(created.error!.code).toBe('23503');

    const m = await createMatch(userClient(editor), orgA, [players[0], players[1]]);
    const { error } = await userClient(editor).from('matches').update({ team_match_id: otherTeam }).eq('id', m.id!);
    expect(error).not.toBeNull();
    expect(error!.code).toBe('23503');
    expect(await teamMatchIdOf(m.id!)).toBeNull();
  });

  it('同じ会でも別の日の団体戦の ID を入れると外部キー違反', async () => {
    const otherDay = (await createTeam(admin, orgA, { date: OTHER_DATE })).id!;
    const created = await createMatch(userClient(editor), orgA, [players[2], players[3]], { team_match_id: otherDay });
    expect(created.error).not.toBeNull();
    expect(created.error!.code).toBe('23503');
  });

  it('団体戦に入ったペアの日付を別の日に変えることはできない', async () => {
    const team = (await createTeam(admin, orgA)).id!;
    const m = await createMatch(admin, orgA, [players[0], players[1]], { team_match_id: team });
    const { error } = await admin.from('matches').update({ date: OTHER_DATE }).eq('id', m.id!);
    expect(error).not.toBeNull();
    expect(error!.code).toBe('23503');
  });

  it('団体戦を削除するとペアは個人戦として残る（team_match_id が NULL・他の列はそのまま）', async () => {
    const team = (await createTeam(userClient(editor), orgA)).id!;
    const m1 = await createMatch(userClient(editor), orgA, [players[0], players[1]], {
      team_match_id: team,
      winner_id: players[0],
      card_diff: 4,
    });
    const m2 = await createMatch(userClient(editor), orgA, [players[2], players[3]], { team_match_id: team });

    const { error } = await userClient(editor).from('team_matches').delete().eq('id', team);
    expect(error).toBeNull();

    const { data } = await admin
      .from('matches')
      .select('id, org_id, date, team_match_id, winner_id, card_diff')
      .in('id', [m1.id!, m2.id!])
      .order('id');
    expect(data).toHaveLength(2);
    for (const row of data!) {
      expect(row.team_match_id).toBeNull();
      expect(row.org_id).toBe(orgA);
      expect(row.date).toBe(DATE);
    }
    expect(data!.find((r) => r.id === m1.id)).toMatchObject({ winner_id: players[0], card_diff: 4 });
  });
});

describe('団体戦の変更履歴と復元', () => {
  let org = '';
  let pair: string[] = [];

  beforeAll(async () => {
    org = await createOrg('team-restore');
    orgs.push(org);
    await addMember(master.id, org, 'master');
    await addMember(editor.id, org, 'editor');
    pair = await createPlayers(org, 4);
  });

  async function restore(args: Record<string, unknown>) {
    const client = userClient(master);
    const pv = await client.rpc('restore_audit_changes', { p_org_id: org, p_dry_run: true, ...args });
    expect(pv.error).toBeNull();
    const run = await client.rpc('restore_audit_changes', {
      p_org_id: org,
      p_dry_run: false,
      p_expected_max_seq: (pv.data as { max_seq: number }).max_seq,
      ...args,
    });
    expect(run.error).toBeNull();
    return { preview: pv.data as { items: Array<{ table_name: string; status: string }> }, result: run.data as { applied_count: number } };
  }

  it('団体戦の作成・削除は監査ログに記録される', async () => {
    const op = crypto.randomUUID();
    const team = (await createTeam(opClient(editor, op), org)).id!;
    const op2 = crypto.randomUUID();
    await opClient(editor, op2).from('team_matches').delete().eq('id', team);

    const logs = await logsOf(org, { recordId: team });
    expect(logs.map((l) => [l.table_name, l.action, l.operation_id])).toEqual([
      ['team_matches', 'INSERT', op],
      ['team_matches', 'DELETE', op2],
    ]);
    expect(logs[0].user_id).toBe(editor.id);
    expect(logs[0].new_data).toMatchObject({ team1_name: '東京', team2_name: '大阪' });
  });

  it('団体戦の作成（ペアの付け替えを含む）を操作単位で戻すと，団体戦が消えペアは個人戦に戻る', async () => {
    const m1 = (await createMatch(userClient(editor), org, [pair[0], pair[1]])).id!;
    const m2 = (await createMatch(userClient(editor), org, [pair[2], pair[3]])).id!;
    const op = crypto.randomUUID();
    const client = opClient(editor, op);
    const team = (await createTeam(client, org)).id!;
    expect((await client.from('matches').update({ team_match_id: team }).in('id', [m1, m2])).error).toBeNull();

    const { preview, result } = await restore({ p_mode: 'operation', p_operation_id: op, p_operation_user_id: editor.id });
    expect(preview.items.every((i) => i.status === 'ok')).toBe(true);
    expect(result.applied_count).toBe(3);

    const { data: t } = await admin.from('team_matches').select('id').eq('id', team);
    expect(t).toEqual([]);
    expect(await teamMatchIdOf(m1)).toBeNull();
    expect(await teamMatchIdOf(m2)).toBeNull();
  });

  it('団体戦の解除（削除）を操作単位で戻すと，団体戦が作り直されペアも団体戦に戻る', async () => {
    const team = (await createTeam(userClient(editor), org, { team1_name: '解除前A' })).id!;
    const m1 = (await createMatch(userClient(editor), org, [pair[0], pair[1]], { team_match_id: team })).id!;
    const m2 = (await createMatch(userClient(editor), org, [pair[2], pair[3]], { team_match_id: team })).id!;

    const op = crypto.randomUUID();
    expect((await opClient(editor, op).from('team_matches').delete().eq('id', team)).error).toBeNull();
    expect(await teamMatchIdOf(m1)).toBeNull();

    const { preview } = await restore({ p_mode: 'operation', p_operation_id: op, p_operation_user_id: editor.id });
    expect(preview.items.some((i) => i.table_name === 'team_matches')).toBe(true);
    expect(preview.items.every((i) => i.status === 'ok')).toBe(true);

    const { data: t } = await admin.from('team_matches').select('team1_name').eq('id', team).single();
    expect(t!.team1_name).toBe('解除前A');
    expect(await teamMatchIdOf(m1)).toBe(team);
    expect(await teamMatchIdOf(m2)).toBe(team);
  });

  it('日時を指定して戻すと，その後に作った団体戦が消え，ペアは個人戦に戻る', async () => {
    const m1 = (await createMatch(userClient(editor), org, [pair[0], pair[1]], { match_no: 7 })).id!;
    const before = await logsOf(org);
    const baseSeq = before.length ? before[before.length - 1].seq : 0;

    const team = (await createTeam(userClient(editor), org, { team1_name: '後から' })).id!;
    await userClient(editor).from('matches').update({ team_match_id: team }).eq('id', m1);
    await userClient(editor).from('team_matches').update({ team2_name: '名前変更' }).eq('id', team);

    const since = (await logsOf(org)).filter((l) => l.seq > baseSeq)[0].created_at;
    const { preview } = await restore({ p_mode: 'since', p_since: since });
    expect(preview.items.every((i) => i.status === 'ok')).toBe(true);

    const { data: t } = await admin.from('team_matches').select('id').eq('id', team);
    expect(t).toEqual([]);
    expect(await teamMatchIdOf(m1)).toBeNull();
  });

  it('日時を指定して戻すと，その後に解除した団体戦が作り直され，ペアも戻る', async () => {
    const team = (await createTeam(userClient(editor), org, { team1_name: '残す団体戦' })).id!;
    const m1 = (await createMatch(userClient(editor), org, [pair[0], pair[1]], { match_no: 8, team_match_id: team })).id!;
    const before = await logsOf(org);
    const baseSeq = before[before.length - 1].seq;

    await userClient(editor).from('team_matches').delete().eq('id', team);

    const since = (await logsOf(org)).filter((l) => l.seq > baseSeq)[0].created_at;
    const { preview } = await restore({ p_mode: 'since', p_since: since });
    expect(preview.items.every((i) => i.status === 'ok')).toBe(true);

    const { data: t } = await admin.from('team_matches').select('team1_name').eq('id', team).single();
    expect(t!.team1_name).toBe('残す団体戦');
    expect(await teamMatchIdOf(m1)).toBe(team);
  });

  it('editor は団体戦の操作を復元できない', async () => {
    const op = crypto.randomUUID();
    await createTeam(opClient(editor, op), org);
    const { error } = await userClient(editor).rpc('restore_audit_changes', {
      p_org_id: org,
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: editor.id,
      p_dry_run: true,
    });
    expect(error).not.toBeNull();
    expect(error!.message).toContain('restore_forbidden');
  });
});
