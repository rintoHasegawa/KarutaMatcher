// @vitest-environment node
/**
 * 団体戦の作成・変更の DB 関数（create_team_match・update_team_match）の統合テスト
 * （ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: Issue #227．
 *   - 団体戦の作成（ペアの付け替えを含む）・変更（チーム名とペアの丸ごと置き換え）は 1 トランザクション．
 *     途中で失敗しても，団体戦・ペアが一部だけ変わった状態は残らない
 *   - SECURITY INVOKER．RLS が利用者の権限で効く（viewer・他の会のメンバーは何も変えられない）．
 *     他の会の行には触れない
 *   - 1 回の呼び出しの変更は監査ログで同じ操作 ID にまとまる
 *   - EXECUTE は authenticated・service_role だけ（anon は呼べない）
 *
 * 前提: `supabase start` でローカルスタックが起動し，20261221154132_team_match_atomic_writes.sql が適用済みであること。
 * 途中の書き込みを失敗させる検証は，psql のトランザクションの中だけで失敗するトリガーを足して行う
 * （ROLLBACK で消えるため，共有のローカル DB に残らない）．docker が使えないときはその分だけスキップする．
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
  opClient,
  psql,
  psqlAvailable,
  userClient,
  type TestUser,
} from './audit-test-helpers';

const DATE = '2026-12-12';
const OTHER_DATE = '2026-12-13';

let orgA = '';
let orgB = '';
let editor: TestUser; // orgA の editor
let viewer: TestUser; // orgA の viewer
let outsider: TestUser; // orgB の editor．orgA には所属しない
let players: string[] = [];

beforeAll(async () => {
  orgA = await createOrg('team-rpc-a');
  orgB = await createOrg('team-rpc-b');
  [editor, viewer, outsider] = await Promise.all([
    createTestUser('trpc-editor'),
    createTestUser('trpc-viewer'),
    createTestUser('trpc-outsider'),
  ]);
  await addMember(editor.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(outsider.id, orgB, 'editor');
  const { data, error } = await admin
    .from('players')
    .insert(Array.from({ length: 2 }, (_, i) => ({ org_id: orgA, name: `団体戦RPC選手${i}-${crypto.randomUUID().slice(0, 6)}` })))
    .select('id');
  expect(error).toBeNull();
  players = (data ?? []).map((r) => r.id as string);
}, 60000);

afterAll(async () => {
  await cleanupOrgs([orgA, orgB]);
  await deleteUsers([editor, viewer, outsider].filter(Boolean).map((u) => u.id));
}, 60000);

/** orgA に対戦を 1 件作る（service role．試合番号は呼び出しごとに変えて他のテストと混ざらないようにする） */
async function createMatch(matchNo: number, values: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await admin
    .from('matches')
    .insert({ org_id: orgA, date: DATE, match_no: matchNo, player1_id: players[0], player2_id: players[1], ...values })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

/** orgA に団体戦を作り，指定したペアを入れる（service role．前提の用意） */
async function createTeamWith(matchIds: string[], date = DATE): Promise<string> {
  const { data, error } = await admin
    .from('team_matches')
    .insert({ org_id: orgA, date, team1_name: '東京', team2_name: '大阪' })
    .select('id')
    .single();
  expect(error).toBeNull();
  if (matchIds.length > 0) {
    const { error: linkError } = await admin.from('matches').update({ team_match_id: data!.id }).in('id', matchIds);
    expect(linkError).toBeNull();
  }
  return data!.id as string;
}

async function teamMatchIdOf(matchId: string): Promise<string | null> {
  const { data, error } = await admin.from('matches').select('team_match_id').eq('id', matchId).single();
  expect(error).toBeNull();
  return data!.team_match_id as string | null;
}

async function teamNamesOf(teamId: string): Promise<[string, string]> {
  const { data, error } = await admin.from('team_matches').select('team1_name, team2_name').eq('id', teamId).single();
  expect(error).toBeNull();
  return [data!.team1_name as string, data!.team2_name as string];
}

async function teamCount(orgId: string): Promise<number> {
  const { count, error } = await admin
    .from('team_matches')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId);
  expect(error).toBeNull();
  return count ?? 0;
}

let nextMatchNo = 1;
/** テストごとに別の試合番号のペアを用意する */
async function freshPairs(n: number): Promise<string[]> {
  const matchNo = nextMatchNo++;
  return Promise.all(Array.from({ length: n }, () => createMatch(matchNo)));
}

function updateTeam(client: SupabaseClient, args: Record<string, unknown>) {
  return client.rpc('update_team_match', { p_org_id: orgA, ...args });
}

function createTeam(client: SupabaseClient, args: Record<string, unknown>) {
  return client.rpc('create_team_match', {
    p_org_id: orgA,
    p_date: DATE,
    p_team1_name: '東京',
    p_team2_name: '大阪',
    ...args,
  });
}

// ------------------------------------------------------------
// update_team_match
// ------------------------------------------------------------

describe('update_team_match（団体戦の変更）', () => {
  it('チーム名とペアを 1 回で置き換え，変更は同じ操作 ID にまとまる', async () => {
    const [m1, m2, m3] = await freshPairs(3);
    const team = await createTeamWith([m1, m2]);
    const op = crypto.randomUUID();

    const { data, error } = await updateTeam(opClient(editor, op), {
      p_team_match_id: team,
      p_team1_name: '京都',
      p_match_ids: [m1, m3],
    });

    expect(error).toBeNull();
    expect(data).toMatchObject({ id: team, date: DATE, team1_name: '京都', team2_name: '大阪' });
    expect(await teamMatchIdOf(m1)).toBe(team);
    expect(await teamMatchIdOf(m2)).toBeNull();
    expect(await teamMatchIdOf(m3)).toBe(team);

    // 団体戦の名前・加えたペア・外したペアの 3 行が，同じ操作・同じ操作者で記録される（変わらない m1 は記録しない）
    const logs = (await logsOf(orgA)).filter((l) => l.operation_id === op);
    expect(logs.map((l) => [l.table_name, l.record_id]).sort()).toEqual(
      [
        ['team_matches', team],
        ['matches', m2],
        ['matches', m3],
      ].sort(),
    );
    expect(logs.every((l) => l.user_id === editor.id)).toBe(true);
  });

  it('名前だけの変更（p_match_ids が NULL）ではペアを変えない', async () => {
    const [m1] = await freshPairs(1);
    const team = await createTeamWith([m1]);
    const { error } = await updateTeam(userClient(editor), { p_team_match_id: team, p_team2_name: '神戸' });
    expect(error).toBeNull();
    expect(await teamNamesOf(team)).toEqual(['東京', '神戸']);
    expect(await teamMatchIdOf(m1)).toBe(team);
  });

  it('外す書き込みの途中で失敗すると，先に行った名前の変更・ペアの追加も残らない（Issue #227 の再現）', async () => {
    const [m1, m2, m3] = await freshPairs(3);
    const team = await createTeamWith([m1, m2]);

    // ペアの追加より後の失敗: 加えるペアは別の団体戦に入っているため加えられず，件数の確認で失敗する．
    // 旧実装（別々のリクエスト）では名前の変更と m2 を外す書き込みが残っていた
    const other = await createTeamWith([m3]);
    const { error } = await updateTeam(userClient(editor), {
      p_team_match_id: team,
      p_team1_name: '名古屋',
      p_match_ids: [m1, m3],
    });

    expect(error?.message).toBe('team_match_pairs_conflict');
    expect(await teamNamesOf(team)).toEqual(['東京', '大阪']);
    expect(await teamMatchIdOf(m1)).toBe(team);
    expect(await teamMatchIdOf(m2)).toBe(team);
    expect(await teamMatchIdOf(m3)).toBe(other);
  });

  it.skipIf(!psqlAvailable)('外す書き込みそのものが DB エラーになっても，加えたペア・名前の変更は取り消される', async () => {
    const [m1, m2, m3] = await freshPairs(3);
    const team = await createTeamWith([m1, m2]);
    const claims = JSON.stringify({ sub: editor.id, role: 'authenticated' });

    // m2 を団体戦から外す UPDATE だけを失敗させるトリガーを，このトランザクションの中だけに足す
    const out = psql(`
      BEGIN;
      CREATE FUNCTION public.test_fail_unlink_${m2.replaceAll('-', '')}() RETURNS trigger
      LANGUAGE plpgsql AS $f$
      BEGIN
        IF OLD.id = '${m2}' AND NEW.team_match_id IS NULL THEN
          RAISE EXCEPTION 'injected_failure';
        END IF;
        RETURN NEW;
      END;
      $f$;
      CREATE TRIGGER test_fail_unlink BEFORE UPDATE ON public.matches
        FOR EACH ROW EXECUTE FUNCTION public.test_fail_unlink_${m2.replaceAll('-', '')}();
      SET LOCAL ROLE authenticated;
      SELECT set_config('request.jwt.claims', '${claims}', true);
      DO $d$
      BEGIN
        PERFORM public.update_team_match('${orgA}', '${team}', '名古屋', NULL, ARRAY['${m1}', '${m3}']::uuid[]);
        PERFORM set_config('test.result', 'ok', true);
      EXCEPTION WHEN OTHERS THEN
        PERFORM set_config('test.result', 'error:' || SQLERRM, true);
      END;
      $d$;
      SELECT 'result=' || current_setting('test.result', true);
      SELECT 'name=' || team1_name FROM public.team_matches WHERE id = '${team}';
      SELECT 'm' || CASE id WHEN '${m1}' THEN '1' WHEN '${m2}' THEN '2' ELSE '3' END
             || '=' || coalesce(team_match_id::text, 'null')
      FROM public.matches WHERE id IN ('${m1}', '${m2}', '${m3}') ORDER BY 1;
      ROLLBACK;
    `);
    const lines = out.split('\n');
    expect(lines).toContain('result=error:injected_failure');
    expect(lines).toContain('name=東京');
    expect(lines).toEqual(expect.arrayContaining([`m1=${team}`, `m2=${team}`, 'm3=null']));
    // 足したトリガーは ROLLBACK で消えている（共有の DB に残さない）
    expect(psql(`SELECT count(*) FROM pg_trigger WHERE tgname = 'test_fail_unlink';`)).toBe('0');
  });

  it('別の日のペアを加えようとすると外部キー違反で失敗し，何も変わらない', async () => {
    const [m1, m2] = await freshPairs(2);
    const otherDay = await createMatch(99, { date: OTHER_DATE });
    const team = await createTeamWith([m1, m2]);
    const { error } = await updateTeam(userClient(editor), {
      p_team_match_id: team,
      p_team1_name: '札幌',
      p_match_ids: [m1, otherDay],
    });
    expect(error?.code).toBe('23503');
    expect(await teamNamesOf(team)).toEqual(['東京', '大阪']);
    expect(await teamMatchIdOf(m2)).toBe(team);
    expect(await teamMatchIdOf(otherDay)).toBeNull();
  });

  it('空の配列は team_match_no_pairs で何も変わらない', async () => {
    const [m1] = await freshPairs(1);
    const team = await createTeamWith([m1]);
    const { error } = await updateTeam(userClient(editor), { p_team_match_id: team, p_team1_name: '仙台', p_match_ids: [] });
    expect(error?.message).toBe('team_match_no_pairs');
    expect(await teamNamesOf(team)).toEqual(['東京', '大阪']);
    expect(await teamMatchIdOf(m1)).toBe(team);
  });

  it('viewer は何も変えられない（NULL が返る）', async () => {
    const [m1, m2] = await freshPairs(2);
    const team = await createTeamWith([m1]);
    const { data, error } = await updateTeam(userClient(viewer), {
      p_team_match_id: team,
      p_team1_name: '広島',
      p_match_ids: [m2],
    });
    expect(error).toBeNull();
    expect(data).toBeNull();
    expect(await teamNamesOf(team)).toEqual(['東京', '大阪']);
    expect(await teamMatchIdOf(m1)).toBe(team);
    expect(await teamMatchIdOf(m2)).toBeNull();
  });

  it('他の会のメンバーは，会の ID を偽っても自分の会の ID を渡しても変えられない', async () => {
    const [m1, m2] = await freshPairs(2);
    const team = await createTeamWith([m1]);
    const client = userClient(outsider);

    const spoofed = await updateTeam(client, { p_team_match_id: team, p_team1_name: '福岡', p_match_ids: [m2] });
    expect(spoofed.error).toBeNull();
    expect(spoofed.data).toBeNull();

    const own = await client.rpc('update_team_match', {
      p_org_id: orgB,
      p_team_match_id: team,
      p_team1_name: '福岡',
      p_match_ids: [m2],
    });
    expect(own.error).toBeNull();
    expect(own.data).toBeNull();

    expect(await teamNamesOf(team)).toEqual(['東京', '大阪']);
    expect(await teamMatchIdOf(m1)).toBe(team);
    expect(await teamMatchIdOf(m2)).toBeNull();
  });
});

// ------------------------------------------------------------
// create_team_match
// ------------------------------------------------------------

describe('create_team_match（団体戦の作成）', () => {
  it('団体戦を作ってペアを入れ，変更は同じ操作 ID にまとまる', async () => {
    const [m1, m2] = await freshPairs(2);
    const op = crypto.randomUUID();
    const { data, error } = await createTeam(opClient(editor, op), { p_match_ids: [m1, m2, m1] });

    expect(error).toBeNull();
    const team = (data as { id: string }).id;
    expect(data).toMatchObject({ date: DATE, team1_name: '東京', team2_name: '大阪' });
    expect(await teamMatchIdOf(m1)).toBe(team);
    expect(await teamMatchIdOf(m2)).toBe(team);

    const logs = (await logsOf(orgA)).filter((l) => l.operation_id === op);
    expect(logs.map((l) => [l.table_name, l.action, l.record_id]).sort()).toEqual(
      [
        ['team_matches', 'INSERT', team],
        ['matches', 'UPDATE', m1],
        ['matches', 'UPDATE', m2],
      ].sort(),
    );
    expect(logs.every((l) => l.user_id === editor.id)).toBe(true);
    const { data: row } = await admin.from('team_matches').select('updated_by').eq('id', team).single();
    expect(row!.updated_by).toBe(editor.id);
  });

  it('ペアの付け替えで失敗すると団体戦も作られない（中身の無い団体戦を残さない）', async () => {
    const [m1, m2] = await freshPairs(2);
    const other = await createTeamWith([m2]);
    const before = await teamCount(orgA);

    const { error } = await createTeam(userClient(editor), { p_match_ids: [m1, m2] });

    expect(error?.message).toBe('team_match_pairs_conflict');
    expect(await teamCount(orgA)).toBe(before);
    expect(await teamMatchIdOf(m1)).toBeNull();
    expect(await teamMatchIdOf(m2)).toBe(other);
  });

  it('別の日のペアを入れようとすると外部キー違反で失敗し，団体戦は作られない', async () => {
    const otherDay = await createMatch(98, { date: OTHER_DATE });
    const before = await teamCount(orgA);
    const { error } = await createTeam(userClient(editor), { p_match_ids: [otherDay] });
    expect(error?.code).toBe('23503');
    expect(await teamCount(orgA)).toBe(before);
  });

  it('空の配列は team_match_no_pairs で団体戦を作らない', async () => {
    const before = await teamCount(orgA);
    const { error } = await createTeam(userClient(editor), { p_match_ids: [] });
    expect(error?.message).toBe('team_match_no_pairs');
    expect(await teamCount(orgA)).toBe(before);
  });

  it('viewer は RLS 違反で作れない', async () => {
    const [m1] = await freshPairs(1);
    const before = await teamCount(orgA);
    const { error } = await createTeam(userClient(viewer), { p_match_ids: [m1] });
    expect(error?.code).toBe('42501');
    expect(await teamCount(orgA)).toBe(before);
    expect(await teamMatchIdOf(m1)).toBeNull();
  });

  it('他の会のメンバーは，他の会に作れず，自分の会の団体戦に他の会のペアも入れられない', async () => {
    const [m1] = await freshPairs(1);
    const before = await teamCount(orgA);

    const spoofed = await createTeam(userClient(outsider), { p_match_ids: [m1] });
    expect(spoofed.error?.code).toBe('42501');
    expect(await teamCount(orgA)).toBe(before);

    const beforeB = await teamCount(orgB);
    const own = await userClient(outsider).rpc('create_team_match', {
      p_org_id: orgB,
      p_date: DATE,
      p_team1_name: '東京',
      p_team2_name: '大阪',
      p_match_ids: [m1],
    });
    expect(own.error?.message).toBe('team_match_pairs_conflict');
    expect(await teamCount(orgB)).toBe(beforeB);
    expect(await teamMatchIdOf(m1)).toBeNull();
  });
});

// ------------------------------------------------------------
// 実行権限
// ------------------------------------------------------------

describe('団体戦の DB 関数の実行権限', () => {
  it.each(['create_team_match', 'update_team_match'])('anon は %s を呼べない', async (fn) => {
    const { error } = await anonClient().rpc(fn, { p_org_id: orgA, p_team_match_id: crypto.randomUUID() });
    expect(error).not.toBeNull();
  });

  it.skipIf(!psqlAvailable)('EXECUTE は authenticated・service_role だけに付き，anon・PUBLIC には無い', () => {
    for (const fn of [
      'public.create_team_match(uuid, date, text, text, uuid[])',
      'public.update_team_match(uuid, uuid, text, text, uuid[])',
    ]) {
      const out = psql(`
        SELECT r || ':' || has_function_privilege(r, '${fn}'::regprocedure, 'EXECUTE')
        FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r ORDER BY r;
        SELECT 'public=' || count(*) FROM pg_proc p, aclexplode(p.proacl) a
        WHERE p.oid = '${fn}'::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE';
        SELECT 'secdef=' || prosecdef FROM pg_proc WHERE oid = '${fn}'::regprocedure;
      `);
      expect(out.split('\n')).toEqual([
        'anon:false',
        'authenticated:true',
        'service_role:true',
        'public=0',
        'secdef=false',
      ]);
    }
  });
});
