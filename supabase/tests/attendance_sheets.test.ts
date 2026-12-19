// @vitest-environment node
/**
 * 出欠表（attendance_sheets・attendance_choices・attendance_responses）の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: Issue #208（調整さんの出欠表の取り込み）．SPEC_01「attendance_sheets」以降・「audit_logs」，SPEC_02「出欠表」．
 *   - RLS: 閲覧（SELECT）は is_org_member(org_id)．INSERT・UPDATE・DELETE は admin / master（3 テーブルとも）
 *     → 他の会のメンバーからは見えない．editor・viewer は直接書き込めない
 *   - apply_attendance_snapshot: EXECUTE は service_role だけ（PUBLIC・anon・authenticated から取り上げる）．
 *     関数内でも出欠表が引数のかるた会のものか確かめ，選手 ID は対象かるた会の選手でなければ NULL にする
 *   - 候補・回答は (sheet_id, org_id) → attendance_sheets (id, org_id) の複合外部キー（別の会の出欠表を指せない）
 *   - 監査: attendance_sheets は登録・削除と title・source_hash の更新だけ記録し，fetched_at・source_updated_at だけの更新は記録しない
 *   - 名前と選手の対応を手で選んで覚える仕組み（attendance_name_links 等）は持たない
 *
 * 前提: `supabase start` でローカルスタックが起動し，20261218044442_attendance_sheets.sql が適用済みであること。
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
  userClient,
  type TestUser,
} from './audit-test-helpers';

const HASH_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const HASH_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

let orgA = '';
let orgB = '';
const orgs: string[] = [];

let admin_: TestUser;
let master: TestUser;
let editor: TestUser;
let viewer: TestUser;
let outsider: TestUser; // orgB の master．orgA には所属しない

let sheetA = '';
let sheetB = '';
let playerA = '';
let playerB = '';

beforeAll(async () => {
  orgA = await createOrg('att-a');
  orgB = await createOrg('att-b');
  orgs.push(orgA, orgB);
  [admin_, master, editor, viewer, outsider] = await Promise.all([
    createTestUser('att-admin'),
    createTestUser('att-master'),
    createTestUser('att-editor'),
    createTestUser('att-viewer'),
    createTestUser('att-outsider'),
  ]);
  await addMember(admin_.id, orgA, 'admin');
  await addMember(master.id, orgA, 'master');
  await addMember(editor.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(outsider.id, orgB, 'master');

  sheetA = await createSheet(orgA, HASH_A, '12月練習日程');
  sheetB = await createSheet(orgB, HASH_A, '他の会の出欠表');
  playerA = await createPlayer(orgA, '出欠選手A');
  playerB = await createPlayer(orgB, '出欠選手B');
  await applySnapshot(admin, orgA, sheetA, '12月練習日程', [choice(0)], [respondent('m1', '山田太郎', playerA)]);
  await applySnapshot(admin, orgB, sheetB, '他の会の出欠表', [choice(0)], [respondent('m1', '他の会の人', playerB)]);
}, 60000);

afterAll(async () => {
  // 共通の cleanupOrgs は出欠表を消さない（organizations への外部キーで会を消せない）ため，先に消す（候補・回答は CASCADE）
  if (orgs.length > 0) await admin.from('attendance_sheets').delete().in('org_id', orgs);
  await cleanupOrgs(orgs);
  await deleteUsers([admin_, master, editor, viewer, outsider].filter(Boolean).map((u) => u.id));
}, 60000);

async function createSheet(orgId: string, hash: string, title: string): Promise<string> {
  const { data, error } = await admin
    .from('attendance_sheets')
    .insert({ org_id: orgId, source_hash: hash, title })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

async function createPlayer(orgId: string, name: string): Promise<string> {
  const { data, error } = await admin
    .from('players')
    .insert({ org_id: orgId, name: `${name}-${crypto.randomUUID().slice(0, 6)}` })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

function choice(position: number, label = `12/${position + 2}(水) 18:00-19:30`) {
  return { position, label, date: `2026-12-${String(position + 2).padStart(2, '0')}`, time_label: '18:00-19:30' };
}

function respondent(memberId: string, name: string, playerId: string | null, answers = [1]) {
  return {
    source_member_id: memberId,
    position: 0,
    name,
    name_key: name,
    comment: null,
    answers,
    player_id: playerId,
  };
}

async function applySnapshot(
  client: SupabaseClient,
  orgId: string,
  sheetId: string,
  title: string,
  choices: unknown[],
  responses: unknown[],
) {
  return client.rpc('apply_attendance_snapshot', {
    p_org_id: orgId,
    p_sheet_id: sheetId,
    p_title: title,
    p_source_updated_at: null,
    p_choices: choices,
    p_responses: responses,
  });
}

const TABLES = ['attendance_sheets', 'attendance_choices', 'attendance_responses'] as const;

function sheetColumn(table: (typeof TABLES)[number]): string {
  return table === 'attendance_sheets' ? 'id' : 'sheet_id';
}

describe('出欠表の RLS（閲覧）', () => {
  it.each(TABLES)('%s: 自分の会のメンバー（viewer を含む）は見られる', async (table) => {
    for (const user of [viewer, editor, master, admin_]) {
      const { data, error } = await userClient(user).from(table).select('org_id').eq(sheetColumn(table), sheetA);
      expect(error).toBeNull();
      expect(data!.length).toBeGreaterThan(0);
      expect(data!.every((r) => r.org_id === orgA)).toBe(true);
    }
  });

  it.each(TABLES)('%s: 他の会のメンバーからは見えない', async (table) => {
    const { data, error } = await userClient(outsider).from(table).select('id').eq(sheetColumn(table), sheetA);
    expect(error).toBeNull();
    expect(data).toEqual([]);

    const { data: byOrg } = await userClient(outsider).from(table).select('id').eq('org_id', orgA);
    expect(byOrg).toEqual([]);

    // 逆向き（orgA のメンバーから orgB の出欠）も見えない
    const { data: reverse } = await userClient(master).from(table).select('id').eq('org_id', orgB);
    expect(reverse).toEqual([]);
  });

  it.each(TABLES)('%s: 未ログイン（anon）からは見えない', async (table) => {
    const { data } = await anonClient().from(table).select('id').eq('org_id', orgA);
    expect(data ?? []).toEqual([]);
  });
});

describe('出欠表の RLS（書き込み）', () => {
  it.each([
    ['editor', () => editor],
    ['viewer', () => viewer],
  ] as const)('%s は出欠表を直接登録できない', async (_label, getUser) => {
    const { data, error } = await userClient(getUser())
      .from('attendance_sheets')
      .insert({ org_id: orgA, source_hash: HASH_B, title: 'x' })
      .select('id');
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
    expect(data).toBeNull();
  });

  it.each([
    ['editor', () => editor],
    ['viewer', () => viewer],
  ] as const)('%s は出欠表・候補・回答を直接変更・削除できない', async (_label, getUser) => {
    const client = userClient(getUser());

    const { data: updSheet } = await client.from('attendance_sheets').update({ title: '書き換え' }).eq('id', sheetA).select('id');
    expect(updSheet ?? []).toEqual([]);
    const { data: updChoice } = await client.from('attendance_choices').update({ label: '書き換え' }).eq('sheet_id', sheetA).select('id');
    expect(updChoice ?? []).toEqual([]);
    const { data: updResp } = await client
      .from('attendance_responses')
      .update({ player_id: null, answers: [3] })
      .eq('sheet_id', sheetA)
      .select('id');
    expect(updResp ?? []).toEqual([]);

    const { data: delResp } = await client.from('attendance_responses').delete().eq('sheet_id', sheetA).select('id');
    expect(delResp ?? []).toEqual([]);
    const { data: delChoice } = await client.from('attendance_choices').delete().eq('sheet_id', sheetA).select('id');
    expect(delChoice ?? []).toEqual([]);
    const { data: delSheet } = await client.from('attendance_sheets').delete().eq('id', sheetA).select('id');
    expect(delSheet ?? []).toEqual([]);

    // 何も変わっていない
    const { data: sheet } = await admin.from('attendance_sheets').select('title').eq('id', sheetA).single();
    expect(sheet!.title).toBe('12月練習日程');
    const { data: resp } = await admin.from('attendance_responses').select('answers, player_id').eq('sheet_id', sheetA);
    expect(resp).toEqual([{ answers: [1], player_id: playerA }]);
    const { count } = await admin
      .from('attendance_choices')
      .select('id', { count: 'exact', head: true })
      .eq('sheet_id', sheetA);
    expect(count).toBe(1);
  });

  it.each([
    ['editor', () => editor],
    ['viewer', () => viewer],
  ] as const)('%s は候補・回答を直接追加できない', async (_label, getUser) => {
    const client = userClient(getUser());
    const { error: cErr } = await client
      .from('attendance_choices')
      .insert({ org_id: orgA, sheet_id: sheetA, position: 99, label: 'x' });
    expect(cErr?.code).toBe('42501');
    const { error: rErr } = await client.from('attendance_responses').insert({
      org_id: orgA,
      sheet_id: sheetA,
      source_member_id: 'x',
      position: 99,
      name: 'x',
      name_key: 'x',
      answers: [1],
    });
    expect(rErr?.code).toBe('42501');
  });

  it('他の会の master は出欠表を変更・削除できない', async () => {
    const client = userClient(outsider);
    const { data: upd } = await client.from('attendance_sheets').update({ title: '乗っ取り' }).eq('id', sheetA).select('id');
    expect(upd ?? []).toEqual([]);
    const { data: del } = await client.from('attendance_sheets').delete().eq('id', sheetA).select('id');
    expect(del ?? []).toEqual([]);
    const { error } = await client.from('attendance_sheets').insert({ org_id: orgA, source_hash: HASH_B, title: 'x' });
    expect(error?.code).toBe('42501');
  });

  it.each([
    ['master', () => master],
    ['admin', () => admin_],
  ] as const)('%s は出欠表を登録・削除できる', async (_label, getUser) => {
    const client = userClient(getUser());
    const { data, error } = await client
      .from('attendance_sheets')
      .insert({ org_id: orgA, source_hash: HASH_B, title: 'master の出欠表' })
      .select('id')
      .single();
    expect(error).toBeNull();
    const { data: deleted, error: dErr } = await client.from('attendance_sheets').delete().eq('id', data!.id).select('id');
    expect(dErr).toBeNull();
    expect(deleted).toHaveLength(1);
  });

  it('同じかるた会に同じ出欠表（ハッシュ）を二重に登録できない', async () => {
    const { error } = await admin.from('attendance_sheets').insert({ org_id: orgA, source_hash: HASH_A, title: '二重' });
    expect(error?.code).toBe('23505');
  });

  it('ハッシュは小文字の 16 進 32 桁だけ（URL そのものは入らない）', async () => {
    for (const bad of ['https://chouseisan.com/s?h=' + HASH_B, HASH_B.toUpperCase(), 'g'.repeat(32), HASH_B.slice(1)]) {
      const { error } = await admin.from('attendance_sheets').insert({ org_id: orgA, source_hash: bad, title: 'x' });
      expect(error?.code).toBe('23514');
    }
  });
});

describe('apply_attendance_snapshot の実行権限', () => {
  it('未ログイン（anon）からは実行できない', async () => {
    const { error } = await applySnapshot(anonClient(), orgA, sheetA, '乗っ取り', [], []);
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });

  it.each([
    ['viewer', () => viewer],
    ['editor', () => editor],
    ['master', () => master],
    ['admin', () => admin_],
  ] as const)('ログインした利用者（%s）からも実行できない', async (_label, getUser) => {
    const { error } = await applySnapshot(userClient(getUser()), orgA, sheetA, '乗っ取り', [], []);
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });

  it('実行できなかった呼び出しでは何も変わらない', async () => {
    const { data: sheet } = await admin.from('attendance_sheets').select('title').eq('id', sheetA).single();
    expect(sheet!.title).toBe('12月練習日程');
    const { count } = await admin
      .from('attendance_responses')
      .select('id', { count: 'exact', head: true })
      .eq('sheet_id', sheetA);
    expect(count).toBe(1);
  });

  it.skipIf(!psqlAvailable)('EXECUTE 権限は service_role だけにある（PUBLIC・anon・authenticated に無い）', () => {
    const sig = 'public.apply_attendance_snapshot(uuid, uuid, text, timestamptz, jsonb, jsonb)';
    const out = psql(
      `select has_function_privilege('anon', '${sig}', 'EXECUTE'),
              has_function_privilege('authenticated', '${sig}', 'EXECUTE'),
              has_function_privilege('service_role', '${sig}', 'EXECUTE');`,
    );
    expect(out).toBe('f|f|t');
    const acl = psql(`select proacl::text from pg_proc where oid = '${sig}'::regprocedure;`);
    // PUBLIC への付与（"=X/..."）が無い
    expect(acl).not.toMatch(/[{,]=X/);
  });

  it.skipIf(!psqlAvailable)('SECURITY INVOKER で，search_path は空', () => {
    const sig = 'public.apply_attendance_snapshot(uuid, uuid, text, timestamptz, jsonb, jsonb)';
    const out = psql(`select prosecdef, array_to_string(proconfig, ',') from pg_proc where oid = '${sig}'::regprocedure;`);
    expect(out).toMatch(/^f\|search_path=("")?$/);
  });
});

describe('apply_attendance_snapshot（service role）', () => {
  it('引数のかるた会と出欠表の会が違えば失敗し，何も変えない', async () => {
    const { error } = await applySnapshot(admin, orgB, sheetA, '乗っ取り', [choice(5)], []);
    expect(error).not.toBeNull();
    const { data } = await admin.from('attendance_sheets').select('title').eq('id', sheetA).single();
    expect(data!.title).toBe('12月練習日程');
    const { data: choices } = await admin.from('attendance_choices').select('position').eq('sheet_id', sheetA);
    expect(choices).toEqual([{ position: 0 }]);
  });

  it('他の会の選手 ID は NULL にして保存する', async () => {
    const sheet = await createSheet(orgA, 'cccccccccccccccccccccccccccccccc', '他の会の選手を指す');
    const { error } = await applySnapshot(admin, orgA, sheet, '他の会の選手を指す', [choice(0)], [
      respondent('m1', '他の会の人', playerB),
      { ...respondent('m2', '自分の会の人', playerA), position: 1 },
    ]);
    expect(error).toBeNull();
    const { data } = await admin
      .from('attendance_responses')
      .select('source_member_id, player_id')
      .eq('sheet_id', sheet)
      .order('source_member_id');
    expect(data).toEqual([
      { source_member_id: 'm1', player_id: null },
      { source_member_id: 'm2', player_id: playerA },
    ]);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('調整さんから消えた候補・回答者は削除し，変わらない行は書き換えない（変更履歴に出ない）', async () => {
    const sheet = await createSheet(orgA, 'dddddddddddddddddddddddddddddddd', '差分');
    expect(
      (await applySnapshot(admin, orgA, sheet, '差分', [choice(0), choice(1)], [
        respondent('m1', '残る人', null, [1, 2]),
        { ...respondent('m2', '消える人', null, [3, 3]), position: 1 },
      ])).error,
    ).toBeNull();
    const before = (await logsOf(orgA)).length;

    expect(
      (await applySnapshot(admin, orgA, sheet, '差分', [choice(0)], [respondent('m1', '残る人', null, [1, 2])])).error,
    ).toBeNull();

    const { data: choices } = await admin.from('attendance_choices').select('position').eq('sheet_id', sheet);
    expect(choices).toEqual([{ position: 0 }]);
    const { data: resp } = await admin.from('attendance_responses').select('source_member_id').eq('sheet_id', sheet);
    expect(resp).toEqual([{ source_member_id: 'm1' }]);

    const added = (await logsOf(orgA)).slice(before);
    // 消えた候補 1 件と回答者 1 人の削除だけが記録される（残った候補・回答，出欠表の取得日時は記録されない）
    expect(added.map((l) => `${l.table_name}:${l.action}`).sort()).toEqual([
      'attendance_choices:DELETE',
      'attendance_responses:DELETE',
    ]);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });
});

describe('複合外部キー（別のかるた会の出欠表を指せない）', () => {
  it('候補は他の会の出欠表を指せない（org_id と出欠表の会が違う）', async () => {
    const { error } = await admin
      .from('attendance_choices')
      .insert({ org_id: orgA, sheet_id: sheetB, position: 50, label: 'x' });
    expect(error?.code).toBe('23503');
  });

  it('回答は他の会の出欠表を指せない（org_id と出欠表の会が違う）', async () => {
    const { error } = await admin.from('attendance_responses').insert({
      org_id: orgA,
      sheet_id: sheetB,
      source_member_id: 'fk',
      position: 50,
      name: 'x',
      name_key: 'x',
      answers: [1],
    });
    expect(error?.code).toBe('23503');
  });

  it('master でも他の会の出欠表に自分の会の候補として紐づけられない', async () => {
    const { error } = await userClient(master)
      .from('attendance_choices')
      .insert({ org_id: orgA, sheet_id: sheetB, position: 51, label: 'x' });
    expect(error).not.toBeNull();
    const { count } = await admin
      .from('attendance_choices')
      .select('id', { count: 'exact', head: true })
      .eq('sheet_id', sheetB)
      .eq('org_id', orgA);
    expect(count).toBe(0);
  });

  it('出欠表を削除すると候補・回答も消える', async () => {
    const sheet = await createSheet(orgA, 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', '削除');
    await applySnapshot(admin, orgA, sheet, '削除', [choice(0)], [respondent('m1', '人', null)]);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
    const { count: c } = await admin.from('attendance_choices').select('id', { count: 'exact', head: true }).eq('sheet_id', sheet);
    const { count: r } = await admin.from('attendance_responses').select('id', { count: 'exact', head: true }).eq('sheet_id', sheet);
    expect(c).toBe(0);
    expect(r).toBe(0);
  });
});

describe('監査ログ', () => {
  it('取得時刻（fetched_at・source_updated_at）だけの更新では記録しない', async () => {
    const before = (await logsOf(orgA, { recordId: sheetA })).length;

    const { error } = await admin
      .from('attendance_sheets')
      .update({ fetched_at: new Date().toISOString(), source_updated_at: new Date().toISOString() })
      .eq('id', sheetA);
    expect(error).toBeNull();

    expect((await logsOf(orgA, { recordId: sheetA })).length).toBe(before);
  });

  it('取り込み直し（内容が変わらない）では何も記録しない', async () => {
    const before = (await logsOf(orgA)).length;

    const { error } = await applySnapshot(admin, orgA, sheetA, '12月練習日程', [choice(0)], [
      respondent('m1', '山田太郎', playerA),
    ]);
    expect(error).toBeNull();

    expect((await logsOf(orgA)).length).toBe(before);
  });

  it('出欠表の名前（title）の変更は記録する', async () => {
    const sheet = await createSheet(orgA, 'ffffffffffffffffffffffffffffffff', '旧名');
    const before = (await logsOf(orgA, { recordId: sheet })).length;

    await applySnapshot(admin, orgA, sheet, '新名', [], []);

    const logs = (await logsOf(orgA, { recordId: sheet })).slice(before);
    expect(logs).toHaveLength(1);
    expect(logs[0].action).toBe('UPDATE');
    expect(logs[0].table_name).toBe('attendance_sheets');
    expect(logs[0].old_data?.title).toBe('旧名');
    expect(logs[0].new_data?.title).toBe('新名');
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('出欠表の登録・削除を記録する', async () => {
    const { data, error } = await userClient(master)
      .from('attendance_sheets')
      .insert({ org_id: orgA, source_hash: '01234567890123456789012345678901', title: '登録と削除' })
      .select('id')
      .single();
    expect(error).toBeNull();
    await userClient(master).from('attendance_sheets').delete().eq('id', data!.id);

    const logs = await logsOf(orgA, { recordId: data!.id as string });
    expect(logs.map((l) => l.action)).toEqual(['INSERT', 'DELETE']);
    expect(logs.every((l) => l.table_name === 'attendance_sheets')).toBe(true);
    expect(logs[0].user_id).toBe(master.id);
  });
});

describe('名前と選手の対応を覚える仕組みは持たない', () => {
  it('attendance_name_links テーブルは存在しない（API から見えない）', async () => {
    const { error } = await admin.from('attendance_name_links').select('*').limit(1);
    expect(error).not.toBeNull();
  });

  it.skipIf(!psqlAvailable)('attendance_name_links テーブルは DB に存在しない', () => {
    expect(psql(`select to_regclass('public.attendance_name_links') is null;`)).toBe('t');
  });
});

describe('取り込み元（source）とアプリの出欠表（Issue #274）', () => {
  it('source を省くと調整さん（chouseisan）になる', async () => {
    const { data } = await admin.from('attendance_sheets').select('source').eq('id', sheetA).single();
    expect(data!.source).toBe('chouseisan');
  });

  it('調整さんの出欠表はハッシュが無ければ保存できない（CHECK 制約）', async () => {
    const { error } = await admin
      .from('attendance_sheets')
      .insert({ org_id: orgA, source: 'chouseisan', source_hash: null, title: 'ハッシュ無し' });
    expect(error?.code).toBe('23514');
  });

  it('アプリの出欠表はハッシュを持てない（CHECK 制約）', async () => {
    const { error } = await admin
      .from('attendance_sheets')
      .insert({ org_id: orgA, source: 'app', source_hash: '99999999999999999999999999999999', title: 'ハッシュ付き' });
    expect(error?.code).toBe('23514');
  });

  it('source は chouseisan・app 以外を受け付けない（CHECK 制約）', async () => {
    const { error } = await admin
      .from('attendance_sheets')
      .insert({ org_id: orgA, source: 'other', source_hash: null, title: '不明' });
    expect(error?.code).toBe('23514');
  });

  it('既存の調整さんの出欠表のハッシュを消してアプリに変えることはできない（両方を揃えないと CHECK で落ちる）', async () => {
    const { error } = await admin.from('attendance_sheets').update({ source_hash: null }).eq('id', sheetA);
    expect(error?.code).toBe('23514');
  });

  it('アプリの出欠表はハッシュ無しで同じ会に複数作れる', async () => {
    const ids: string[] = [];
    for (const title of ['アプリ1', 'アプリ2']) {
      const { data, error } = await admin
        .from('attendance_sheets')
        .insert({ org_id: orgA, source: 'app', title })
        .select('id')
        .single();
      expect(error).toBeNull();
      ids.push(data!.id as string);
    }
    await admin.from('attendance_sheets').delete().in('id', ids);
  });

  it('apply_attendance_snapshot はアプリの出欠表を拒み（attendance_sheet_not_chouseisan），何も変えない', async () => {
    const { data: sheet, error: insertError } = await admin
      .from('attendance_sheets')
      .insert({ org_id: orgA, source: 'app', title: 'アプリの出欠表' })
      .select('id, fetched_at')
      .single();
    expect(insertError).toBeNull();
    const id = sheet!.id as string;
    await admin
      .from('attendance_choices')
      .insert({ org_id: orgA, sheet_id: id, position: 0, label: '1/6(水)', date: '2027-01-06' });

    const { error } = await applySnapshot(admin, orgA, id, '上書き', [choice(3)], [respondent('m1', '紛れ込み', null)]);
    expect(error?.message).toContain('attendance_sheet_not_chouseisan');

    const { data: after } = await admin.from('attendance_sheets').select('title, fetched_at').eq('id', id).single();
    expect(after!.title).toBe('アプリの出欠表');
    expect(after!.fetched_at).toBe(sheet!.fetched_at);
    const { data: choices } = await admin.from('attendance_choices').select('position, label').eq('sheet_id', id);
    expect(choices).toEqual([{ position: 0, label: '1/6(水)' }]);
    const { count } = await admin
      .from('attendance_responses')
      .select('id', { count: 'exact', head: true })
      .eq('sheet_id', id);
    expect(count).toBe(0);
    await admin.from('attendance_sheets').delete().eq('id', id);
  });

  it('apply_attendance_snapshot の実行権限は変わらず service_role だけ', async () => {
    const { error } = await applySnapshot(userClient(master), orgA, sheetA, '乗っ取り', [], []);
    expect(error?.code).toBe('42501');
  });
});
