// @vitest-environment node
/**
 * 対戦決定の下書き（match_drafts）の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 対象: supabase/migrations/20261222142111_match_drafts.sql（Issue #257）
 *   - RLS と権限: 会のメンバー（viewer を含む）は読める．書けるのは editor 以上．他の会・anon・OAuth は拒否．
 *     DELETE は誰にも許さない
 *   - save_match_draft: version による楽観ロック．古ければ最新を返す．最初の作成が重なっても 1 つだけ成功
 *   - commit_match_draft: 採番・対戦・団体戦・休み・下書きの片付けが 1 トランザクション．
 *     同時に呼んでも 1 回分だけ作られ，途中で失敗したら何も残らない
 *   - 通知: draft_change に version だけを載せて送る
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 * psql による検証（通知・関数の権限）は docker が使えないときだけスキップする。
 * 同時実行のテストは，どの順に処理されても成り立つ結果（成功の数・残った行）だけを確かめる。
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  ANON_KEY,
  SUPABASE_URL,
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
import { obtainOAuthToken } from './oauth-test-helpers';

const DATE = '2026-12-01';
const NEXT_STATE = { v: 1, next: true };

let orgA = '';
let orgB = '';
let editor: TestUser; // orgA の editor
let master: TestUser; // orgA の master
let viewer: TestUser; // orgA の viewer
let outsider: TestUser; // orgB の master．orgA には所属しない
/** editor が同意した AI クライアント（OAuth のトークン） */
let oauthClient: SupabaseClient;
let players: string[] = [];
const oauthClients: string[] = [];

beforeAll(async () => {
  [orgA, orgB] = [await createOrg('draft-a'), await createOrg('draft-b')];
  [editor, master, viewer, outsider] = await Promise.all(
    ['editor', 'master', 'viewer', 'outsider'].map((label) => createTestUser(`draft-${label}`)),
  );
  await addMember(editor.id, orgA, 'editor');
  await addMember(master.id, orgA, 'master');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(outsider.id, orgB, 'master');

  const { data, error } = await admin
    .from('players')
    .insert([1, 2, 3, 4, 5].map((n) => ({ org_id: orgA, name: `draft-p${n}` })))
    .select('id');
  expect(error).toBeNull();
  players = data!.map((p) => p.id as string);

  const { accessToken } = await obtainOAuthToken(editor, oauthClients);
  oauthClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
});

afterAll(async () => {
  for (const id of oauthClients) await admin.auth.admin.oauth.deleteClient(id);
  await cleanupOrgs([orgA, orgB]);
  await deleteUsers([editor, master, viewer, outsider].filter(Boolean).map((u) => u.id));
});

/** 各テストは「orgA の下書きが version 5・対戦は無し」から始める */
beforeEach(async () => {
  for (const table of ['match_rests', 'matches', 'team_matches', 'match_drafts']) {
    const { error } = await admin.from(table).delete().eq('org_id', orgA);
    expect(error).toBeNull();
  }
  const { error } = await admin
    .from('match_drafts')
    .insert({ org_id: orgA, version: 5, date: DATE, state: { v: 1, who: 'seed' } });
  expect(error).toBeNull();
});

function save(client: SupabaseClient, version: number, state: unknown = { v: 1 }) {
  return client.rpc('save_match_draft', {
    p_org_id: orgA,
    p_expected_version: version,
    p_date: DATE,
    p_state: state,
  });
}

function commit(client: SupabaseClient, version: number, overrides: Record<string, unknown> = {}) {
  const [p1, p2, p3, p4, p5] = players;
  const teamId = crypto.randomUUID();
  return client.rpc('commit_match_draft', {
    p_org_id: orgA,
    p_expected_version: version,
    p_date: DATE,
    p_pairs: [
      { player1_id: p1, player2_id: p2, player1_rank: 'A', player2_rank: 'B', note: 'メモ', team_match_id: teamId },
      { player1_id: p3, player2_id: p4, player1_rank: 'C', player2_rank: 'D', note: null, team_match_id: null },
    ],
    p_teams: [{ id: teamId, team1_name: '東京', team2_name: '大阪' }],
    p_rest_player_id: p5,
    p_next_state: NEXT_STATE,
    ...overrides,
  });
}

async function draftRow() {
  const { data, error } = await admin
    .from('match_drafts')
    .select('version, date, state, updated_by')
    .eq('org_id', orgA)
    .maybeSingle();
  expect(error).toBeNull();
  return data;
}

/** orgA の対戦・団体戦・休みの件数 */
async function savedCounts() {
  const counts: Record<string, number> = {};
  for (const table of ['matches', 'team_matches', 'match_rests']) {
    const { data, error } = await admin.from(table).select('id').eq('org_id', orgA);
    expect(error).toBeNull();
    counts[table] = data!.length;
  }
  return counts;
}

const NOTHING_SAVED = { matches: 0, team_matches: 0, match_rests: 0 };

describe('RLS と権限', () => {
  it('viewer・editor は自分の会の下書きを読める．他の会のメンバーには見えない', async () => {
    for (const user of [viewer, editor]) {
      const { data } = await userClient(user).from('match_drafts').select('version').eq('org_id', orgA);
      expect(data).toEqual([{ version: 5 }]);
    }
    const { data } = await userClient(outsider).from('match_drafts').select('version').eq('org_id', orgA);
    expect(data).toEqual([]);
  });

  it.each([
    ['viewer', () => userClient(viewer)],
    ['他の会の master', () => userClient(outsider)],
    ['OAuth のトークン（editor が許可した AI クライアント）', () => oauthClient],
  ])('%sは保存・確定・直接の書き込みができず，何も変わらない', async (_label, client) => {
    const before = await draftRow();

    // 「他の人が先に書いた」と区別できるよう，専用のエラーにする
    const forbidden = { code: '42501', message: 'match_draft_forbidden' };
    expect((await save(client(), 5)).error).toMatchObject(forbidden);
    expect((await commit(client(), 5)).error).toMatchObject(forbidden);

    const updated = await client().from('match_drafts').update({ state: {} }).eq('org_id', orgA).select();
    expect(updated.data ?? []).toEqual([]);
    expect(await draftRow()).toEqual(before);
    expect(await savedCounts()).toEqual(NOTHING_SAVED);

    await admin.from('match_drafts').delete().eq('org_id', orgA);
    const inserted = await client().from('match_drafts').insert({ org_id: orgA, version: 1, date: DATE, state: {} });
    expect(inserted.error?.code).toBe('42501');
    expect(await draftRow()).toBeNull();
  });

  it('OAuth のトークンでも読み取りはできる', async () => {
    const { data } = await oauthClient.from('match_drafts').select('version').eq('org_id', orgA);
    expect(data).toEqual([{ version: 5 }]);
  });

  it('anon は読めず，どちらの関数も実行できない', async () => {
    const anon = anonClient();
    expect((await anon.from('match_drafts').select('version')).error?.code).toBe('42501');
    expect((await save(anon, 5)).error?.code).toBe('42501');
    expect((await commit(anon, 5)).error?.code).toBe('42501');
  });

  it('master でも行を消せない（version を単調増加に保つ）．会を消すと一緒に消える', async () => {
    const { error } = await userClient(master).from('match_drafts').delete().eq('org_id', orgA);
    expect(error?.code).toBe('42501');
    expect(await draftRow()).not.toBeNull();

    const orgId = await createOrg('draft-cascade');
    await admin.from('match_drafts').insert({ org_id: orgId, version: 1, date: DATE, state: {} });
    await cleanupOrgs([orgId]);
    const { data } = await admin.from('match_drafts').select('org_id').eq('org_id', orgId);
    expect(data).toEqual([]);
  });

  it.skipIf(!psqlAvailable)('保存・確定は authenticated だけが，通知の関数は誰も直接実行できない', () => {
    const out = psql(`
      SELECT f || ':' || r || ':' || has_function_privilege(r, 'public.' || f, 'EXECUTE')
      FROM unnest(ARRAY[
        'save_match_draft(uuid,bigint,date,jsonb)',
        'commit_match_draft(uuid,bigint,date,jsonb,jsonb,uuid,jsonb)',
        'realtime_notify_match_draft_change()'
      ]) f, unnest(ARRAY['anon', 'authenticated', 'service_role']) r;
    `);
    expect(out.split('\n').filter((line) => line.endsWith(':true')).sort()).toEqual([
      'commit_match_draft(uuid,bigint,date,jsonb,jsonb,uuid,jsonb):authenticated:true',
      'save_match_draft(uuid,bigint,date,jsonb):authenticated:true',
    ]);
  });
});

describe('save_match_draft（楽観ロック）', () => {
  it('見ていた version が今と同じなら書き換え，version を 1 進めて書いた人を残す', async () => {
    const { data, error } = await save(userClient(editor), 5, { v: 1, who: 'editor' });
    expect(error).toBeNull();
    expect(data).toEqual({ ok: true, version: 6, updated_at: expect.any(String) });
    expect(await draftRow()).toEqual({
      version: 6,
      date: DATE,
      state: { v: 1, who: 'editor' },
      updated_by: editor.id,
    });
  });

  it.each([0, 4, 6])('version が違えば（%i）書かずに最新の下書きを返す', async (version) => {
    const { data, error } = await save(userClient(editor), version, { v: 1, who: 'late' });
    expect(error).toBeNull();
    expect(data).toMatchObject({ ok: false, version: 5, date: DATE, state: { v: 1, who: 'seed' } });
    expect(await draftRow()).toMatchObject({ version: 5, state: { v: 1, who: 'seed' } });
  });

  it('下書きが無いのに 0 以外を指定したら，version 0（まだ無い）として返す', async () => {
    await admin.from('match_drafts').delete().eq('org_id', orgA);
    const { data } = await save(userClient(editor), 5);
    expect(data).toMatchObject({ ok: false, version: 0, date: null, state: null });
  });

  it.each([
    ['最初の作成', 0, 1],
    ['書き換え', 5, 6],
  ])('%sが重なっても 1 つだけ成功し，ほかには成功した内容が返る', async (_label, expected, saved) => {
    if (expected === 0) await admin.from('match_drafts').delete().eq('org_id', orgA);

    const results = await Promise.all(
      [editor, master, editor, master].map((user, i) => save(userClient(user), expected, { v: 1, who: i })),
    );

    expect(results.map((r) => r.error)).toEqual([null, null, null, null]);
    const row = await draftRow();
    expect(results.filter((r) => r.data.ok)).toHaveLength(1);
    expect(row).toMatchObject({ version: saved, state: { who: results.findIndex((r) => r.data.ok) } });
    for (const { data } of results.filter((r) => !r.data.ok)) {
      expect(data).toMatchObject({ version: saved, state: row!.state });
    }
  });

  it('200,000 バイトを超える下書きとオブジェクトでない下書きは拒否する', async () => {
    const client = userClient(editor);
    // {"a": "..."} の外側は 9 バイト．日本語は 1 文字 3 バイトとして数える
    expect((await save(client, 5, { a: 'x'.repeat(200_000 - 9) })).data).toMatchObject({ ok: true, version: 6 });
    expect((await save(client, 6, { a: 'x'.repeat(200_000 - 8) })).error?.code).toBe('23514');
    expect((await save(client, 6, { a: 'あ'.repeat(70_000) })).error?.code).toBe('23514');
    expect((await save(client, 6, [1])).error?.code).toBe('23514');
    expect(await draftRow()).toMatchObject({ version: 6 });
  });
});

describe('commit_match_draft（確定）', () => {
  it('その日の次の番号で対戦・団体戦・休みを作り，下書きを次の状態にする．履歴では 1 つの操作になる', async () => {
    const [p1, p2, p3, p4, p5] = players;
    const existing = { org_id: orgA, player1_id: p1, player2_id: p2 };
    await admin.from('matches').insert([
      { ...existing, date: DATE, match_no: 3 },
      { ...existing, date: '2026-12-02', match_no: 9 },
    ]);

    const { data, error } = await commit(userClient(editor), 5);

    expect(error).toBeNull();
    expect(data).toEqual({ match_no: 4, version: 6, updated_at: expect.any(String) });
    const { data: teams } = await admin.from('team_matches').select('id, date, team1_name, team2_name').eq('org_id', orgA);
    expect(teams).toEqual([{ id: expect.any(String), date: DATE, team1_name: '東京', team2_name: '大阪' }]);
    const { data: matches } = await admin
      .from('matches')
      .select('player1_id, player2_id, player1_rank, player2_rank, note, team_match_id, updated_by')
      .eq('org_id', orgA)
      .eq('date', DATE)
      .eq('match_no', 4)
      .order('player1_rank');
    expect(matches).toEqual([
      { player1_id: p1, player2_id: p2, player1_rank: 'A', player2_rank: 'B', note: 'メモ', team_match_id: teams![0].id, updated_by: editor.id },
      { player1_id: p3, player2_id: p4, player1_rank: 'C', player2_rank: 'D', note: '', team_match_id: null, updated_by: editor.id },
    ]);
    const { data: rests } = await admin.from('match_rests').select('date, match_no, player_id').eq('org_id', orgA);
    expect(rests).toEqual([{ date: DATE, match_no: 4, player_id: p5 }]);
    expect(await draftRow()).toMatchObject({ version: 6, state: NEXT_STATE });

    // 下書きは変更履歴に残さない．確定で作った行は，利用者の 1 つの操作として残る
    const logs = await logsOf(orgA);
    expect(logs.some((log) => log.table_name === 'match_drafts')).toBe(false);
    const teamLog = logs.find((log) => log.record_id === teams![0].id && log.action === 'INSERT')!;
    const operation = logs.filter((log) => log.operation_id === teamLog.operation_id);
    expect(operation.map((log) => log.table_name).sort()).toEqual(['match_rests', 'matches', 'matches', 'team_matches']);
    expect(new Set(operation.map((log) => log.user_id))).toEqual(new Set([editor.id]));
  });

  it('同時に何回確定しても 1 回分だけ作られ，残りは conflict になる', async () => {
    const results = await Promise.all([editor, master, editor, master].map((user) => commit(userClient(user), 5)));

    expect(results.filter((r) => r.error === null).map((r) => r.data)).toEqual([
      { match_no: 1, version: 6, updated_at: expect.any(String) },
    ]);
    expect(results.flatMap((r) => (r.error ? [r.error.message] : []))).toEqual(Array(3).fill('match_draft_conflict'));
    expect(await savedCounts()).toEqual({ matches: 2, team_matches: 1, match_rests: 1 });
    expect(await draftRow()).toMatchObject({ version: 6, state: NEXT_STATE });
  });

  it('保存と確定が重なっても，どちらか片方だけが成り立つ', async () => {
    const [saved, committed] = await Promise.all([
      save(userClient(master), 5, { v: 1, who: 'master' }),
      commit(userClient(editor), 5),
    ]);
    const commitWon = committed.error === null;

    expect(saved.data.ok).toBe(!commitWon);
    if (!commitWon) expect(committed.error!.message).toBe('match_draft_conflict');
    expect((await savedCounts()).matches).toBe(commitWon ? 2 : 0);
    expect(await draftRow()).toMatchObject({ version: 6, state: commitWon ? NEXT_STATE : { v: 1, who: 'master' } });
  });

  it.each<[string, number, () => Record<string, unknown>, string]>([
    ['version が古い', 4, () => ({}), 'P0001'],
    ['ペアが無い', 5, () => ({ p_pairs: [] }), 'P0001'],
    // 休みは最後に入れるため，団体戦・対戦を作った後の失敗になる
    ['休みの選手が存在しない（対戦を作った後の失敗）', 5, () => ({ p_rest_player_id: crypto.randomUUID() }), '23503'],
    ['次の下書きが大きすぎる（最後の書き込みの失敗）', 5, () => ({ p_next_state: { a: 'x'.repeat(200_000) } }), '23514'],
  ])('%sときは，対戦・団体戦・休み・下書きのどれも変えない', async (_label, version, overrides, code) => {
    const before = await draftRow();
    const { error } = await commit(userClient(editor), version, overrides());
    expect(error?.code).toBe(code);
    expect(await savedCounts()).toEqual(NOTHING_SAVED);
    expect(await draftRow()).toEqual(before);
  });

  it('下書きがまだ無ければ conflict になる', async () => {
    await admin.from('match_drafts').delete().eq('org_id', orgA);
    expect((await commit(userClient(editor), 5)).error?.message).toBe('match_draft_conflict');
    expect(await savedCounts()).toEqual(NOTHING_SAVED);
  });

  it('対戦が消えて休みだけが残っている番号に当たったら，休みを置き換える', async () => {
    await admin.from('match_rests').insert({ org_id: orgA, date: DATE, match_no: 1, player_id: players[0] });
    expect((await commit(userClient(editor), 5)).error).toBeNull();
    const { data } = await admin.from('match_rests').select('match_no, player_id').eq('org_id', orgA);
    expect(data).toEqual([{ match_no: 1, player_id: players[4] }]);
  });
});

describe.skipIf(!psqlAvailable)('変更の通知（draft_change）', () => {
  /** editor として 1 トランザクションで実行し，その中で送られた通知を返す（ロールバックして残さない） */
  function sentBy(sql: string): { topic: string; private: boolean; extension: string; payload: Record<string, unknown> }[] {
    const claims = JSON.stringify({ sub: editor.id, role: 'authenticated' });
    const out = psql(`
      BEGIN;
      CREATE TEMP TABLE _before ON COMMIT DROP AS SELECT id FROM realtime.messages;
      SET LOCAL ROLE authenticated;
      SELECT set_config('request.jwt.claims', '${claims}', true);
      ${sql}
      RESET ROLE;
      SELECT 'msg=' || jsonb_build_object('topic', topic, 'private', private, 'extension', extension, 'payload', payload)::text
      FROM realtime.messages
      WHERE event = 'draft_change' AND topic IN ('org:${orgA}', 'org:${orgB}') AND id NOT IN (SELECT id FROM _before);
      ROLLBACK;
    `);
    return out
      .split('\n')
      .filter((line) => line.startsWith('msg='))
      .map((line) => JSON.parse(line.slice(4)));
  }

  it('書き込むと，その会のチャンネルに version だけを 1 通送る（中身・操作者は載せない）', () => {
    const messages = sentBy(
      `SELECT public.save_match_draft('${orgA}', 5, '${DATE}', '{"v": 1, "participantIds": ["secret"]}'::jsonb);`,
    );
    expect(messages).toHaveLength(1);
    const [{ payload, ...message }] = messages;
    expect(message).toEqual({ topic: `org:${orgA}`, private: true, extension: 'broadcast' });
    // id は realtime.send が付ける
    expect(payload).toEqual({ id: expect.any(String), version: 6 });
  });

  it('version が違って書き込まれなかったときは送らない', () => {
    expect(sentBy(`SELECT public.save_match_draft('${orgA}', 4, '${DATE}', '{"v": 1}'::jsonb);`)).toEqual([]);
  });
});
