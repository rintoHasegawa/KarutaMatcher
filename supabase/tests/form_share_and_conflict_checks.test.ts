// @vitest-environment node
/**
 * 保存時の衝突を検知する DB 関数（save_match_results・save_match_pairings・update_team_match_if_unchanged）の
 * 統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: Issue #258．
 *   - SECURITY INVOKER．authenticated だけが実行できる
 *   - viewer・他の会のメンバー・未ログイン・AI 連携（OAuth）のトークンでは何も書けない
 *   - 画面が編集を始めたときの値が今の値と 1 件でも違えば，何も書かずに衝突を返す（全部成功か全部失敗）
 *   - 衝突が無ければ書き，変えていない行・欄には触れない
 *   - 2 つの接続から同時に保存しても，片方が衝突になる
 *
 * 対象: supabase/migrations/20261224062440_form_share_and_conflict_checks.sql
 * あわせて，選手の保存（DB 関数を使わず UPDATE の条件で判定する updatePlayerIfUnchanged）も実 DB で確かめる
 * （同じファイルの Broadcast の送信のポリシーは realtime_org_channel.test.ts で確かめる）
 *
 * 前提: `supabase start` でローカルスタックが起動し，上のマイグレーションが適用済みであること。
 * psql による検証は docker が使えないときだけスキップする。
 */
import { spawn } from 'node:child_process';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { updatePlayerIfUnchanged } from '@/lib/api/player-conflict';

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
  opClient,
  psql,
  psqlAvailable,
  serviceClient,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import { obtainOAuthToken } from './oauth-test-helpers';

const DATE = '2026-12-12';
const SETUP_TIMEOUT = 60000;

let orgA = '';
let orgB = '';
let editor: TestUser; // orgA の editor
let editor2: TestUser; // orgA の editor（同時に保存するもう 1 人）
let viewer: TestUser; // orgA の viewer
let outsider: TestUser; // orgB の master．orgA には所属しない
let aiClient: SupabaseClient; // editor が許可した AI 連携のトークン
let P: string[] = []; // orgA の選手
const usersToDelete: string[] = [];
const oauthClientsToDelete: string[] = [];

async function newUser(label: string): Promise<TestUser> {
  const user = await createTestUser(label);
  usersToDelete.push(user.id);
  return user;
}

beforeAll(async () => {
  orgA = await createOrg('conflict-a');
  orgB = await createOrg('conflict-b');
  [editor, editor2, viewer, outsider] = await Promise.all([
    newUser('cf-editor'),
    newUser('cf-editor2'),
    newUser('cf-viewer'),
    newUser('cf-outsider'),
  ]);
  await addMember(editor.id, orgA, 'editor');
  await addMember(editor2.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(outsider.id, orgB, 'master');

  const { data, error } = await admin
    .from('players')
    .insert(Array.from({ length: 8 }, (_, i) => ({ org_id: orgA, name: `衝突選手${i}` })))
    .select('id');
  expect(error).toBeNull();
  P = data!.map((r) => r.id as string);

  const oauth = await obtainOAuthToken(editor, oauthClientsToDelete);
  aiClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${oauth.accessToken}` } },
  });
}, SETUP_TIMEOUT);

afterAll(async () => {
  for (const id of oauthClientsToDelete) await admin.auth.admin.oauth.deleteClient(id);
  await cleanupOrgs([orgA, orgB].filter(Boolean));
  await deleteUsers(usersToDelete);
}, SETUP_TIMEOUT);

// ------------------------------------------------------------
// 共通の道具
// ------------------------------------------------------------

type MatchRow = {
  id: string;
  match_no: number;
  player1_id: string;
  player2_id: string;
  player1_rank: string | null;
  winner_id: string | null;
  card_diff: number | null;
  note: string;
  team_match_id: string | null;
  updated_by: string | null;
};

const MATCH_COLUMNS =
  'id, match_no, player1_id, player2_id, player1_rank, winner_id, card_diff, note, team_match_id, updated_by';

let nextMatchNo = 1;

/** 新しい試合番号でペアを作る（service role．テストどうしが混ざらないよう試合番号は毎回変える） */
async function createMatches(
  rows: Record<string, unknown>[],
  matchNo = nextMatchNo++,
): Promise<{ matchNo: number; ids: string[] }> {
  const ids: string[] = [];
  for (const row of rows) {
    const { data, error } = await admin
      .from('matches')
      .insert({ org_id: orgA, date: DATE, match_no: matchNo, note: '', ...row })
      .select('id')
      .single();
    expect(error).toBeNull();
    ids.push(data!.id as string);
  }
  return { matchNo, ids };
}

async function matchOf(id: string): Promise<MatchRow | null> {
  const { data, error } = await admin.from('matches').select(MATCH_COLUMNS).eq('id', id).maybeSingle();
  expect(error).toBeNull();
  return data as MatchRow | null;
}

async function matchesOf(matchNo: number): Promise<MatchRow[]> {
  const { data, error } = await admin
    .from('matches')
    .select(MATCH_COLUMNS)
    .eq('org_id', orgA)
    .eq('match_no', matchNo)
    .order('id');
  expect(error).toBeNull();
  return data as MatchRow[];
}

async function restOf(matchNo: number): Promise<string | null> {
  const { data, error } = await admin
    .from('match_rests')
    .select('player_id')
    .eq('org_id', orgA)
    .eq('match_no', matchNo)
    .maybeSingle();
  expect(error).toBeNull();
  return (data?.player_id as string | undefined) ?? null;
}

async function setRest(matchNo: number, playerId: string): Promise<void> {
  const { error } = await admin
    .from('match_rests')
    .insert({ org_id: orgA, date: DATE, match_no: matchNo, player_id: playerId });
  expect(error).toBeNull();
}

async function createTeam(matchIds: string[], names = ['東京', '大阪']): Promise<string> {
  const { data, error } = await admin
    .from('team_matches')
    .insert({ org_id: orgA, date: DATE, team1_name: names[0], team2_name: names[1] })
    .select('id')
    .single();
  expect(error).toBeNull();
  const link = await admin.from('matches').update({ team_match_id: data!.id }).in('id', matchIds);
  expect(link.error).toBeNull();
  return data!.id as string;
}

async function teamOf(teamId: string): Promise<{ names: string[]; matchIds: string[] } | null> {
  const team = await admin.from('team_matches').select('team1_name, team2_name').eq('id', teamId).maybeSingle();
  expect(team.error).toBeNull();
  if (!team.data) return null;
  const matches = await admin.from('matches').select('id').eq('team_match_id', teamId);
  expect(matches.error).toBeNull();
  return {
    names: [team.data.team1_name as string, team.data.team2_name as string],
    matchIds: matches.data!.map((m) => m.id as string).sort(),
  };
}

type ResultFields = { winner_id?: string | null; card_diff?: number | null; note?: string };

function resultChange(id: string, set: ResultFields, expected: ResultFields, players = [P[0], P[1]]) {
  return { id, player1_id: players[0], player2_id: players[1], set, expected };
}

function saveResults(client: SupabaseClient, changes: unknown[], orgId = orgA) {
  return client.rpc('save_match_results', { p_org_id: orgId, p_changes: changes });
}

type PairingChanges = {
  deletes?: string[];
  updates?: Record<string, unknown>[];
  inserts?: Record<string, unknown>[];
  rest?: string | null;
};

function pairingArgs(
  matchNo: number,
  expected: { pairs: Record<string, string[]>; rest?: string | null },
  changes: PairingChanges,
  orgId = orgA,
) {
  return {
    p_org_id: orgId,
    p_date: DATE,
    p_match_no: matchNo,
    p_expected: { rest: null, ...expected },
    p_changes: { deletes: [], updates: [], inserts: [], rest: null, ...changes },
  };
}

function savePairings(client: SupabaseClient, ...args: Parameters<typeof pairingArgs>) {
  return client.rpc('save_match_pairings', pairingArgs(...args));
}

function pair(player1: string, player2: string, extra: Record<string, unknown> = {}) {
  return { player1_id: player1, player2_id: player2, player1_rank: 'A', player2_rank: 'B', ...extra };
}

function updateTeam(
  client: SupabaseClient,
  teamId: string,
  expected: { names: string[]; matchIds: string[] },
  changes: Record<string, unknown>,
  orgId = orgA,
) {
  return client.rpc('update_team_match_if_unchanged', {
    p_org_id: orgId,
    p_team_match_id: teamId,
    p_expected_team1_name: expected.names[0],
    p_expected_team2_name: expected.names[1],
    p_expected_match_ids: expected.matchIds,
    ...changes,
  });
}

/** 書いてはいけない利用者のクライアント（拒否の確認に使う） */
const FORBIDDEN_CLIENTS: [string, () => SupabaseClient][] = [
  ['viewer', () => userClient(viewer)],
  ['他の会の master', () => userClient(outsider)],
  ['未ログイン', () => anonClient()],
  ['AI 連携のトークン', () => aiClient],
];

/**
 * 別の接続（psql）で user として sql を実行し，コミットせずに holdSeconds 秒とどめてからコミットする．
 * sql を実行し終えた時点で戻る（この時点で行のロックを握っている）
 */
async function holdTransaction(
  user: TestUser,
  sql: string,
  holdSeconds: number,
): Promise<{ done: Promise<void> }> {
  const container = process.env.SUPABASE_TEST_DB_CONTAINER ?? 'supabase_db_KarutaMatcher';
  const child = spawn('docker', [
    'exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1',
  ]);
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr))));
  });
  const ready = new Promise<void>((resolve) => {
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      if (stdout.includes('HOLDING')) resolve();
    });
  });
  const claims = JSON.stringify({ sub: user.id, role: 'authenticated' });
  child.stdin.end(`
    BEGIN;
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claims', '${claims}', true);
    ${sql}
    SELECT 'HOLDING';
    SELECT pg_sleep(${holdSeconds});
    COMMIT;
  `);
  await Promise.race([ready, done]);
  expect(stdout, stderr).toContain('HOLDING');
  return { done };
}

const json = (value: unknown) => `'${JSON.stringify(value)}'::jsonb`;

// ------------------------------------------------------------
// 関数の権限
// ------------------------------------------------------------

describe.skipIf(!psqlAvailable)('関数の権限', () => {
  it.each([
    'save_match_results(uuid,jsonb)',
    'save_match_pairings(uuid,date,integer,jsonb,jsonb)',
    'update_team_match_if_unchanged(uuid,uuid,text,text,uuid[],text,text,uuid[])',
  ])('%s は SECURITY INVOKER・search_path 固定で，authenticated だけが実行できる', (signature) => {
    const out = psql(`
      SELECT r || ':' || has_function_privilege(r, 'public.${signature}', 'EXECUTE')
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r ORDER BY 1;
      SELECT 'definer:' || prosecdef || ':' || array_to_string(proconfig, ',')
      FROM pg_proc WHERE oid = 'public.${signature}'::regprocedure;
      SELECT 'public:' || count(*) FROM pg_proc, aclexplode(proacl) a
      WHERE oid = 'public.${signature}'::regprocedure AND a.grantee = 0;
    `);
    expect(out.split('\n')).toEqual([
      'anon:false',
      'authenticated:true',
      'service_role:false',
      'definer:false:search_path=""',
      'public:0',
    ]);
  });
});

// ------------------------------------------------------------
// save_match_results
// ------------------------------------------------------------

describe('save_match_results（対戦の結果の保存）', () => {
  it('変えた欄だけを保存し，変えていない欄・行には触れない', async () => {
    const { ids } = await createMatches([
      { player1_id: P[0], player2_id: P[1], winner_id: P[0], card_diff: 5, note: '元の備考' },
      { player1_id: P[2], player2_id: P[3], note: '別の対戦' },
    ]);
    const op = crypto.randomUUID();

    const { data, error } = await saveResults(opClient(editor, op), [
      resultChange(ids[0], { card_diff: 12 }, { card_diff: 5 }),
    ]);

    expect(error).toBeNull();
    expect(data).toEqual({ ok: true });
    expect(await matchOf(ids[0])).toMatchObject({
      winner_id: P[0],
      card_diff: 12,
      note: '元の備考',
      updated_by: editor.id,
    });
    expect(await matchOf(ids[1])).toMatchObject({ winner_id: null, note: '別の対戦', updated_by: null });
    const logs = (await logsOf(orgA)).filter((l) => l.operation_id === op);
    expect(logs.map((l) => l.record_id)).toEqual([ids[0]]);
  });

  it('変えていない欄をほかの人が保存していても，その値を残して自分の欄を保存する', async () => {
    const { ids } = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);
    await admin.from('matches').update({ note: 'ほかの人の備考' }).eq('id', ids[0]);

    const { data } = await saveResults(userClient(editor), [
      resultChange(ids[0], { winner_id: P[1], card_diff: 3 }, { winner_id: null, card_diff: null }),
    ]);

    expect(data).toEqual({ ok: true });
    expect(await matchOf(ids[0])).toMatchObject({ winner_id: P[1], card_diff: 3, note: 'ほかの人の備考' });
  });

  it('値を消す（null に戻す）保存ができる', async () => {
    const { ids } = await createMatches([{ player1_id: P[0], player2_id: P[1], winner_id: P[0], card_diff: 5 }]);
    const { data } = await saveResults(userClient(editor), [
      resultChange(ids[0], { winner_id: null, card_diff: null }, { winner_id: P[0], card_diff: 5 }),
    ]);
    expect(data).toEqual({ ok: true });
    expect(await matchOf(ids[0])).toMatchObject({ winner_id: null, card_diff: null });
  });

  it('1 件でも衝突すれば，衝突していない欄・対戦も含めて何も書かず，ぶつかった欄と今の値を返す', async () => {
    const { ids } = await createMatches([
      { player1_id: P[0], player2_id: P[1], card_diff: 9, note: '先に保存' },
      { player1_id: P[2], player2_id: P[3] },
    ]);

    const { data, error } = await saveResults(userClient(editor), [
      resultChange(ids[1], { card_diff: 1 }, { card_diff: null }, [P[2], P[3]]),
      resultChange(
        ids[0],
        { winner_id: P[0], card_diff: 4, note: '自分の備考' },
        { winner_id: null, card_diff: null, note: '' },
      ),
    ]);

    expect(error).toBeNull();
    const result = data as { ok: boolean; conflicts: { field: string }[] };
    expect(result.ok).toBe(false);
    expect(result.conflicts.sort((a, b) => a.field.localeCompare(b.field))).toEqual([
      { id: ids[0], field: 'card_diff', current: 9 },
      { id: ids[0], field: 'note', current: '先に保存' },
    ]);
    expect(await matchOf(ids[0])).toMatchObject({ winner_id: null, card_diff: 9, note: '先に保存', updated_by: null });
    expect(await matchOf(ids[1])).toMatchObject({ card_diff: null, updated_by: null });
  });

  it('ほかの人が消していた（今の値が null）ときも衝突になる', async () => {
    const { ids } = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);
    const { data } = await saveResults(userClient(editor), [
      resultChange(ids[0], { card_diff: 4 }, { card_diff: 5 }),
    ]);
    expect(data).toEqual({ ok: false, conflicts: [{ id: ids[0], field: 'card_diff', current: null }] });
    expect((await matchOf(ids[0]))!.card_diff).toBeNull();
  });

  it('ほかの人が先に同じ値で保存していたときは衝突にしない', async () => {
    const { ids } = await createMatches([{ player1_id: P[0], player2_id: P[1], card_diff: 7 }]);
    const { data } = await saveResults(userClient(editor), [
      resultChange(ids[0], { card_diff: 7, note: '追記' }, { card_diff: null, note: '' }),
    ]);
    expect(data).toEqual({ ok: true });
    expect(await matchOf(ids[0])).toMatchObject({ card_diff: 7, note: '追記' });
  });

  it('対戦が削除されていた・選手が替わっていたら何も書かない．左右の入れ替えだけなら保存する', async () => {
    const { ids } = await createMatches([
      { player1_id: P[0], player2_id: P[2] },
      { player1_id: P[4], player2_id: P[5] },
      { player1_id: P[7], player2_id: P[6] },
    ]);
    const missing = crypto.randomUUID();

    const { data } = await saveResults(userClient(editor), [
      resultChange(missing, { card_diff: 1 }, { card_diff: null }),
      resultChange(ids[0], { card_diff: 1 }, { card_diff: null }), // 画面では P0 と P1 の対戦だった
      resultChange(ids[1], { card_diff: 1 }, { card_diff: null }, [P[4], P[5]]),
    ]);
    const result = data as { ok: boolean; conflicts: { id: string; field: string }[] };
    expect(result.ok).toBe(false);
    expect(result.conflicts).toHaveLength(2);
    expect(result.conflicts).toEqual(
      expect.arrayContaining([
        { id: missing, field: 'match' },
        { id: ids[0], field: 'players' },
      ]),
    );
    expect((await matchOf(ids[0]))!.card_diff).toBeNull();
    expect((await matchOf(ids[1]))!.card_diff).toBeNull();

    const swapped = await saveResults(userClient(editor), [
      resultChange(ids[2], { winner_id: P[6] }, { winner_id: null }, [P[6], P[7]]),
    ]);
    expect(swapped.data).toEqual({ ok: true });
    expect((await matchOf(ids[2]))!.winner_id).toBe(P[6]);
  });

  it.each(FORBIDDEN_CLIENTS)('%s では書けない', async (_label, client) => {
    const { ids } = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);
    const { data, error } = await saveResults(client(), [
      resultChange(ids[0], { card_diff: 4 }, { card_diff: null }),
    ]);
    expect(data).toBeNull();
    expect(error?.code).toBe('42501');
    expect(await matchOf(ids[0])).toMatchObject({ card_diff: null, updated_by: null });
  });

  it('自分の会の ID を渡しても，他の会の対戦は書けない', async () => {
    const { ids } = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);
    const { data } = await saveResults(
      userClient(outsider),
      [resultChange(ids[0], { card_diff: 4 }, { card_diff: null })],
      orgB,
    );
    expect(data).toEqual({ ok: false, conflicts: [{ id: ids[0], field: 'match' }] });
    expect((await matchOf(ids[0]))!.card_diff).toBeNull();
  });

  it('service role では実行できない', async () => {
    const { error } = await saveResults(serviceClient(), []);
    expect(error?.code).toBe('42501');
  });

  it.skipIf(!psqlAvailable)('ほかの人の保存がコミットされる前に保存しても，待ってから衝突になる', async () => {
    const { ids } = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);
    const first = await holdTransaction(
      editor,
      `SELECT public.save_match_results('${orgA}', ${json([
        resultChange(ids[0], { card_diff: 10 }, { card_diff: null }),
      ])});`,
      1.5,
    );

    const { data, error } = await saveResults(userClient(editor2), [
      resultChange(ids[0], { card_diff: 20 }, { card_diff: null }),
    ]);
    await first.done;

    expect(error).toBeNull();
    expect(data).toEqual({ ok: false, conflicts: [{ id: ids[0], field: 'card_diff', current: 10 }] });
    expect((await matchOf(ids[0]))!.card_diff).toBe(10);
  });

  it('複数の対戦を逆の順で同時に保存しても，デッドロックせず片方だけが成功する', async () => {
    for (let i = 0; i < 5; i++) {
      const { ids } = await createMatches([
        { player1_id: P[0], player2_id: P[1] },
        { player1_id: P[2], player2_id: P[3] },
      ]);
      const changes = (diff: number) => [
        resultChange(ids[0], { card_diff: diff }, { card_diff: null }),
        resultChange(ids[1], { card_diff: diff }, { card_diff: null }, [P[2], P[3]]),
      ];
      const results = await Promise.all([
        saveResults(userClient(editor), changes(10)),
        saveResults(userClient(editor2), changes(20).reverse()),
      ]);
      expect(results.map((r) => r.error)).toEqual([null, null]);
      const oks = results.map((r) => (r.data as { ok: boolean }).ok);
      expect([...oks].sort()).toEqual([false, true]);
      const winner = oks[0] ? 10 : 20;
      expect((await matchOf(ids[0]))!.card_diff).toBe(winner);
      expect((await matchOf(ids[1]))!.card_diff).toBe(winner);
    }
  });
});

// ------------------------------------------------------------
// save_match_pairings
// ------------------------------------------------------------

describe('save_match_pairings（試合の組み合わせの保存）', () => {
  it('ペアの変更・削除・追加と休みを 1 回で保存し，変えていないペアには触れない', async () => {
    const { matchNo, ids } = await createMatches([
      { player1_id: P[0], player2_id: P[1], winner_id: P[0], card_diff: 5, note: 'そのまま' },
      { player1_id: P[2], player2_id: P[3], winner_id: P[2], card_diff: 8, note: '消える' },
      { player1_id: P[4], player2_id: P[5] },
    ]);
    const other = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);

    const { data, error } = await savePairings(
      userClient(editor),
      matchNo,
      { pairs: { [ids[0]]: [P[0], P[1]], [ids[1]]: [P[2], P[3]], [ids[2]]: [P[4], P[5]] } },
      {
        updates: [pair(P[2], P[4], { id: ids[1] })],
        deletes: [ids[2]],
        inserts: [pair(P[5], P[6])],
        rest: P[3],
      },
    );

    expect(error).toBeNull();
    expect(data).toEqual({ ok: true, remaining: 3 });
    expect(await matchOf(ids[0])).toMatchObject({ winner_id: P[0], card_diff: 5, note: 'そのまま', updated_by: null });
    // 選手が替わったペアの結果は消える
    expect(await matchOf(ids[1])).toMatchObject({
      player1_id: P[2],
      player2_id: P[4],
      player1_rank: 'A',
      winner_id: null,
      card_diff: null,
      note: '',
      updated_by: editor.id,
    });
    expect(await matchOf(ids[2])).toBeNull();
    const rows = await matchesOf(matchNo);
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => !ids.includes(r.id))).toMatchObject({ player1_id: P[5], player2_id: P[6] });
    expect(await restOf(matchNo)).toBe(P[3]);
    // ほかの試合には触れない
    expect(await matchOf(other.ids[0])).toMatchObject({ player1_id: P[0], player2_id: P[1], updated_by: null });
  });

  it('左右の入れ替えだけなら結果を残す', async () => {
    const { matchNo, ids } = await createMatches([
      { player1_id: P[0], player2_id: P[1], winner_id: P[0], card_diff: 5, note: '備考' },
    ]);
    const { data } = await savePairings(
      userClient(editor),
      matchNo,
      { pairs: { [ids[0]]: [P[0], P[1]] } },
      { updates: [pair(P[1], P[0], { id: ids[0] })] },
    );
    expect(data).toEqual({ ok: true, remaining: 1 });
    expect(await matchOf(ids[0])).toMatchObject({
      player1_id: P[1],
      player2_id: P[0],
      winner_id: P[0],
      card_diff: 5,
      note: '備考',
    });
  });

  describe('画面で見ていた組み合わせから変わっていたら，何も書かずに今の全体を返す', () => {
    async function setup() {
      const { matchNo, ids } = await createMatches([
        { player1_id: P[0], player2_id: P[1] },
        { player1_id: P[2], player2_id: P[3] },
      ]);
      await setRest(matchNo, P[6]);
      return { matchNo, ids };
    }
    const seen = (ids: string[]) => ({
      pairs: { [ids[0]]: [P[0], P[1]], [ids[1]]: [P[2], P[3]] },
      rest: P[6],
    });

    it.each<[string, (matchNo: number, ids: string[]) => Promise<unknown>]>([
      ['選手が替わっていた', async (_no, ids) => admin.from('matches').update({ player2_id: P[5] }).eq('id', ids[1])],
      ['左右が入れ替わっていた', async (_no, ids) =>
        admin.from('matches').update({ player1_id: P[3], player2_id: P[2] }).eq('id', ids[1])],
      ['ペアが足されていた', async (no) => createMatches([{ player1_id: P[4], player2_id: P[5] }], no)],
      ['ペアが消されていた', async (_no, ids) => admin.from('matches').delete().eq('id', ids[1])],
      ['休みが替わっていた', async (no) =>
        admin.from('match_rests').update({ player_id: P[7] }).eq('org_id', orgA).eq('match_no', no)],
      ['休みが消されていた', async (no) =>
        admin.from('match_rests').delete().eq('org_id', orgA).eq('match_no', no)],
    ])('%s', async (_label, changeByOthers) => {
      const { matchNo, ids } = await setup();
      await changeByOthers(matchNo, ids);
      const before = await matchesOf(matchNo);
      const restBefore = await restOf(matchNo);

      const { data, error } = await savePairings(userClient(editor), matchNo, seen(ids), {
        updates: [pair(P[0], P[7], { id: ids[0] })],
        inserts: [pair(P[1], P[4])],
        rest: null,
      });

      expect(error).toBeNull();
      expect(data).toEqual({
        ok: false,
        pairs: Object.fromEntries(before.map((r) => [r.id, [r.player1_id, r.player2_id]])),
        rest: restBefore,
      });
      expect(await matchesOf(matchNo)).toEqual(before);
      expect(await restOf(matchNo)).toBe(restBefore);
    });
  });

  it('ペアを全部消すと休みも消え，空になった団体戦も消える（ペアが残る団体戦は残す）', async () => {
    const { matchNo, ids } = await createMatches([
      { player1_id: P[0], player2_id: P[1] },
      { player1_id: P[2], player2_id: P[3] },
      { player1_id: P[4], player2_id: P[5] },
    ]);
    await setRest(matchNo, P[6]);
    const emptied = await createTeam([ids[0]]);
    const kept = await createTeam([ids[1], ids[2]]);

    const first = await savePairings(
      userClient(editor),
      matchNo,
      { pairs: { [ids[0]]: [P[0], P[1]], [ids[1]]: [P[2], P[3]], [ids[2]]: [P[4], P[5]] }, rest: P[6] },
      { deletes: [ids[0], ids[1]], rest: P[6] },
    );
    expect(first.data).toEqual({ ok: true, remaining: 1 });
    expect(await teamOf(emptied)).toBeNull();
    expect(await teamOf(kept)).toMatchObject({ matchIds: [ids[2]] });
    expect(await restOf(matchNo)).toBe(P[6]);

    const second = await savePairings(
      userClient(editor),
      matchNo,
      { pairs: { [ids[2]]: [P[4], P[5]] }, rest: P[6] },
      { deletes: [ids[2]], rest: P[6] },
    );
    expect(second.data).toEqual({ ok: true, remaining: 0 });
    expect(await restOf(matchNo)).toBeNull();
    expect(await teamOf(kept)).toBeNull();
  });

  it('途中の書き込みが失敗したら，先に行った削除も含めて何も変わらない', async () => {
    const { matchNo, ids } = await createMatches([
      { player1_id: P[0], player2_id: P[1] },
      { player1_id: P[2], player2_id: P[3] },
    ]);
    const before = await matchesOf(matchNo);
    const { error } = await savePairings(
      userClient(editor),
      matchNo,
      { pairs: { [ids[0]]: [P[0], P[1]], [ids[1]]: [P[2], P[3]] } },
      { deletes: [ids[0]], inserts: [pair(P[4], crypto.randomUUID())] },
    );
    expect(error?.code).toBe('23503');
    expect(await matchesOf(matchNo)).toEqual(before);
  });

  it.each(FORBIDDEN_CLIENTS)('%s では書けない', async (_label, client) => {
    const { matchNo, ids } = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);
    const before = await matchesOf(matchNo);
    const { data, error } = await savePairings(
      client(),
      matchNo,
      { pairs: { [ids[0]]: [P[0], P[1]] } },
      { deletes: [ids[0]], inserts: [pair(P[2], P[3])], rest: P[4] },
    );
    expect(data).toBeNull();
    expect(error?.code).toBe('42501');
    expect(await matchesOf(matchNo)).toEqual(before);
    expect(await restOf(matchNo)).toBeNull();
  });

  it('自分の会の ID を渡しても，他の会のペアは消せない', async () => {
    const { matchNo, ids } = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);
    const { data } = await savePairings(
      userClient(outsider),
      matchNo,
      { pairs: { [ids[0]]: [P[0], P[1]] } },
      { deletes: [ids[0]] },
      orgB,
    );
    expect(data).toEqual({ ok: false, pairs: {}, rest: null });
    expect(await matchOf(ids[0])).not.toBeNull();
  });

  it.skipIf(!psqlAvailable)('ほかの人がペアを足す保存のコミット前に保存しても，待ってから衝突になる', async () => {
    const { matchNo, ids } = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);
    const seen = { pairs: { [ids[0]]: [P[0], P[1]] } };
    const args = pairingArgs(matchNo, seen, { inserts: [pair(P[2], P[3])] });
    const first = await holdTransaction(
      editor,
      `SELECT public.save_match_pairings('${orgA}', '${DATE}', ${matchNo}, ${json(args.p_expected)}, ${json(args.p_changes)});`,
      1.5,
    );

    const { data, error } = await savePairings(userClient(editor2), matchNo, seen, {
      inserts: [pair(P[3], P[4])],
    });
    await first.done;

    expect(error).toBeNull();
    expect(data).toMatchObject({ ok: false });
    expect(Object.values((data as { pairs: Record<string, string[]> }).pairs)).toEqual(
      expect.arrayContaining([
        [P[0], P[1]],
        [P[2], P[3]],
      ]),
    );
    expect(await matchesOf(matchNo)).toHaveLength(2);
  });

  it('同時に保存すると，片方だけが成功する', async () => {
    for (let i = 0; i < 5; i++) {
      const { matchNo, ids } = await createMatches([{ player1_id: P[0], player2_id: P[1] }]);
      const seen = { pairs: { [ids[0]]: [P[0], P[1]] } };
      const results = await Promise.all([
        savePairings(userClient(editor), matchNo, seen, { rest: P[2] }),
        savePairings(userClient(editor2), matchNo, seen, { rest: P[3] }),
      ]);
      expect(results.map((r) => r.error)).toEqual([null, null]);
      const oks = results.map((r) => (r.data as { ok: boolean }).ok);
      expect([...oks].sort()).toEqual([false, true]);
      expect(await restOf(matchNo)).toBe(oks[0] ? P[2] : P[3]);
    }
  });
});

// ------------------------------------------------------------
// update_team_match_if_unchanged
// ------------------------------------------------------------

describe('update_team_match_if_unchanged（団体戦の変更）', () => {
  async function setup() {
    const { ids } = await createMatches([
      { player1_id: P[0], player2_id: P[1] },
      { player1_id: P[2], player2_id: P[3] },
      { player1_id: P[4], player2_id: P[5] },
    ]);
    const teamId = await createTeam([ids[0], ids[1]]);
    return { ids, teamId, seen: { names: ['東京', '大阪'], matchIds: [ids[1], ids[0]] } };
  }

  it('見ていた内容のままなら，名前と含めるペアを変更する（ペアの順は問わない）', async () => {
    const { ids, teamId, seen } = await setup();
    const { data, error } = await updateTeam(userClient(editor), teamId, seen, {
      p_team1_name: '京都',
      p_match_ids: [ids[0], ids[2]],
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ id: teamId, team1_name: '京都', team2_name: '大阪' });
    expect(await teamOf(teamId)).toEqual({ names: ['京都', '大阪'], matchIds: [ids[0], ids[2]].sort() });
  });

  it('名前だけの変更ではペアを変えない', async () => {
    const { ids, teamId, seen } = await setup();
    const { error } = await updateTeam(userClient(editor), teamId, seen, { p_team2_name: '神戸' });
    expect(error).toBeNull();
    expect(await teamOf(teamId)).toEqual({ names: ['東京', '神戸'], matchIds: [ids[0], ids[1]].sort() });
  });

  it.each<[string, (teamId: string, ids: string[]) => PromiseLike<unknown>]>([
    ['チーム 1 の名前', (teamId) => admin.from('team_matches').update({ team1_name: '札幌' }).eq('id', teamId)],
    ['チーム 2 の名前', (teamId) => admin.from('team_matches').update({ team2_name: '札幌' }).eq('id', teamId)],
    ['加えたペア', (teamId, ids) => admin.from('matches').update({ team_match_id: teamId }).eq('id', ids[2])],
    ['外したペア', (_teamId, ids) => admin.from('matches').update({ team_match_id: null }).eq('id', ids[1])],
  ])('ほかの人が先に変えていたら何も変えず team_match_changed になる（%s）', async (_label, changeByOthers) => {
    const { ids, teamId, seen } = await setup();
    await changeByOthers(teamId, ids);
    const before = await teamOf(teamId);

    const { data, error } = await updateTeam(userClient(editor), teamId, seen, {
      p_team1_name: '京都',
      p_match_ids: [ids[0]],
    });

    expect(data).toBeNull();
    expect(error?.message).toBe('team_match_changed');
    expect(await teamOf(teamId)).toEqual(before);
  });

  it('削除された団体戦は NULL を返す', async () => {
    const { data, error } = await updateTeam(
      userClient(editor),
      crypto.randomUUID(),
      { names: ['東京', '大阪'], matchIds: [] },
      { p_team1_name: '京都' },
    );
    expect(error).toBeNull();
    expect(data).toBeNull();
  });

  it.each(FORBIDDEN_CLIENTS)('%s では何も変えられない', async (_label, client) => {
    const { ids, teamId, seen } = await setup();
    const before = await teamOf(teamId);
    const { data } = await updateTeam(client(), teamId, seen, { p_team1_name: '京都', p_match_ids: [ids[2]] });
    expect(data).toBeNull();
    expect(await teamOf(teamId)).toEqual(before);
  });

  it('自分の会の ID を渡しても，他の会の団体戦は変えられない', async () => {
    const { teamId, seen } = await setup();
    const { data } = await updateTeam(userClient(outsider), teamId, seen, { p_team1_name: '京都' }, orgB);
    expect(data).toBeNull();
    expect((await teamOf(teamId))!.names).toEqual(['東京', '大阪']);
  });

  it.skipIf(!psqlAvailable)('ほかの人の保存がコミットされる前に保存しても，待ってから衝突になる', async () => {
    const { ids, teamId, seen } = await setup();
    // 名前は変えず，ペアだけを加える（名前の比較だけでは気付けない変更）
    const first = await holdTransaction(
      editor,
      `SELECT public.update_team_match_if_unchanged('${orgA}', '${teamId}', '東京', '大阪',
         ARRAY['${ids[0]}', '${ids[1]}']::uuid[], NULL, NULL,
         ARRAY['${ids[0]}', '${ids[1]}', '${ids[2]}']::uuid[]);`,
      1.5,
    );

    const { error } = await updateTeam(userClient(editor2), teamId, seen, {
      p_team1_name: '京都',
      p_match_ids: [ids[0], ids[1]],
    });
    await first.done;

    expect(error?.message).toBe('team_match_changed');
    expect(await teamOf(teamId)).toEqual({ names: ['東京', '大阪'], matchIds: [...ids].sort() });
  });
});

// ------------------------------------------------------------
// updatePlayerIfUnchanged（選手．DB 関数を使わず，UPDATE の条件に変更前の値を付ける）
// ------------------------------------------------------------

describe('updatePlayerIfUnchanged（選手の保存）', () => {
  const EXPECTED = {
    name: '山田',
    nameKana: 'やまだ',
    rank: 'C',
    gradeOptionId: null,
    isGuest: true,
    isActive: true,
    guestOrgName: 'A会',
  };

  async function createPlayer(values: Record<string, unknown> = {}): Promise<string> {
    const { data, error } = await admin
      .from('players')
      .insert({
        org_id: orgA,
        name: '山田',
        name_kana: 'やまだ',
        rank: 'C',
        is_guest: true,
        guest_org_name: 'A会',
        ...values,
      })
      .select('id')
      .single();
    expect(error).toBeNull();
    return data!.id as string;
  }

  async function playerOf(id: string) {
    const { data, error } = await admin.from('players').select('*').eq('id', id).single();
    expect(error).toBeNull();
    return data;
  }

  /** 画面は全部の欄を送る．values だけを変えた保存 */
  function save(user: TestUser, playerId: string, values: Record<string, unknown>, expected = EXPECTED) {
    return updatePlayerIfUnchanged(
      userClient(user),
      { orgId: orgA, playerId },
      {
        name: '山田',
        name_kana: 'やまだ',
        rank: 'C',
        grade_option_id: null,
        is_guest: true,
        is_active: true,
        guest_org_name: 'A会',
        updated_by: user.id,
        ...values,
      },
      expected,
    );
  }

  it('変えた欄だけを書き，変えていない欄はほかの人の保存を残す', async () => {
    const id = await createPlayer();
    await admin.from('players').update({ rank: 'A', guest_org_name: null }).eq('id', id);

    const result = await save(editor, id, { name: '佐藤' });

    expect(result.kind).toBe('updated');
    expect(await playerOf(id)).toMatchObject({ name: '佐藤', rank: 'A', guest_org_name: null, updated_by: editor.id });
  });

  it('変えた欄がぶつかったら，ぶつかっていない欄も含めて何も書かない', async () => {
    const id = await createPlayer();
    await admin.from('players').update({ name: '鈴木' }).eq('id', id);

    const result = await save(editor, id, { name: '佐藤', rank: 'B' });

    expect(result).toEqual({ kind: 'conflict', conflicts: { name: '鈴木' } });
    expect(await playerOf(id)).toMatchObject({ name: '鈴木', rank: 'C', updated_by: null });
  });

  it('会名だけを変える間にゲストから外されていたら，ゲスト・会名の両方がぶつかる', async () => {
    const id = await createPlayer();
    await admin.from('players').update({ is_guest: false, guest_org_name: null }).eq('id', id);

    const result = await save(editor, id, { guest_org_name: 'B会' });

    expect(result).toEqual({ kind: 'conflict', conflicts: { isGuest: false, guestOrgName: null } });
    expect(await playerOf(id)).toMatchObject({ is_guest: false, guest_org_name: null });
  });

  it('読みがカタカナだった頃のデータも，変えたときにぶつからず保存できる', async () => {
    const id = await createPlayer({ name_kana: 'ヤマダ' });
    const result = await save(editor, id, { name_kana: 'さとう' });
    expect(result.kind).toBe('updated');
    expect((await playerOf(id))!.name_kana).toBe('さとう');
  });

  it('同じ欄を同時に保存すると，片方だけが書かれ，もう片方は衝突になる', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await createPlayer();
      const results = await Promise.all([
        save(editor, id, { name: '佐藤' }),
        save(editor2, id, { name: '鈴木' }),
      ]);
      expect(results.map((r) => r.kind).sort()).toEqual(['conflict', 'updated']);
      const winner = results[0].kind === 'updated' ? '佐藤' : '鈴木';
      expect(results.find((r) => r.kind === 'conflict')).toEqual({ kind: 'conflict', conflicts: { name: winner } });
      expect((await playerOf(id))!.name).toBe(winner);
    }
  });

  it('別の欄を同時に保存すると，両方とも残る', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await createPlayer();
      const results = await Promise.all([
        save(editor, id, { name: '佐藤' }),
        save(editor2, id, { rank: 'A' }),
      ]);
      expect(results.map((r) => r.kind)).toEqual(['updated', 'updated']);
      expect(await playerOf(id)).toMatchObject({ name: '佐藤', rank: 'A' });
    }
  });
});
