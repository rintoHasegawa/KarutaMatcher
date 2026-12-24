// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { makeRequest } from '@/test-utils/request';
import {
  createAuthedMockClient,
  createAuthUser,
  createMockSupabaseClient,
  type MockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { DELETE, PUT } from './route';

const USER = createAuthUser();
const TEAM_ID = '00000000-0000-4000-8000-0000000000d1';
const OTHER_TEAM = '00000000-0000-4000-8000-0000000000d2';
const DATE = '2026-04-01';
const M1 = '00000000-0000-4000-8000-0000000000c1';
const M2 = '00000000-0000-4000-8000-0000000000c2';
const M3 = '00000000-0000-4000-8000-0000000000c3';

function put(body: Record<string, unknown>, id = TEAM_ID) {
  return [
    makeRequest(`http://localhost/api/team-matches/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  ] as const;
}

function del(id = TEAM_ID) {
  return [
    makeRequest(`http://localhost/api/team-matches/${id}`, { method: 'DELETE' }),
    { params: Promise.resolve({ id }) },
  ] as const;
}

function pairRows(rows: Array<{ id: string; match_no?: number; team_match_id?: string | null }>) {
  return { data: rows.map((r) => ({ date: DATE, match_no: 2, team_match_id: null, ...r })) };
}

const TEAM_ROW = { data: { id: TEAM_ID, date: DATE } };
const UPDATED = { id: TEAM_ID, date: DATE, team1_name: '東京', team2_name: '大阪' };

type RpcClient = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

/** 団体戦の DB 関数（update_team_match）の結果を返す rpc を足す */
function withRpc(client: MockSupabaseClient, result: { data?: unknown; error?: unknown } = {}): RpcClient {
  const c = client as RpcClient;
  c.rpc = vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
  return c;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/team-matches/[id]', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PUT(...put({ team1Name: '東京' }));
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    const client = createAuthedMockClient({ ...USER, role: 'viewer' });
    mockApiClient.current = client;
    const res = await PUT(...put({ team1Name: '東京' }));
    expect(res.status).toBe(403);
    expect(client.calls.team_matches).toBeUndefined();
  });

  test('ID が UUID の形でなければ 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(...put({ team1Name: '東京' }, 'abc'));
    expect(res.status).toBe(404);
  });

  test('更新する項目が無ければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(...put({}));
    expect(res.status).toBe(400);
  });

  test('チーム名が不正（51 文字）なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(...put({ team1Name: 'あ'.repeat(51) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.invalidTeamName);
  });

  test('他の会・存在しない団体戦なら 404 で何も書き換えない', async () => {
    const client = withRpc(createAuthedMockClient(USER, { tables: { team_matches: [{ data: null }] } }));
    mockApiClient.current = client;
    const res = await PUT(...put({ team1Name: '東京' }));
    expect(res.status).toBe(404);
    expect(client.calls.team_matches.eq).toContainEqual(['org_id', USER.orgId]);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('書き込みの時点で団体戦が見えない（RPC が NULL）なら 404', async () => {
    const client = withRpc(createAuthedMockClient(USER, { tables: { team_matches: [TEAM_ROW] } }), { data: null });
    mockApiClient.current = client;
    const res = await PUT(...put({ team1Name: '東京' }));
    expect(res.status).toBe(404);
  });

  test('名前だけの変更ではペアを渡さない（p_match_ids が null）', async () => {
    const client = withRpc(createAuthedMockClient(USER, { tables: { team_matches: [TEAM_ROW] } }), { data: UPDATED });
    mockApiClient.current = client;
    const res = await PUT(...put({ team1Name: ' 東京 ' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(UPDATED);
    expect(client.rpc).toHaveBeenCalledWith('update_team_match', {
      p_org_id: USER.orgId,
      p_team_match_id: TEAM_ID,
      p_team1_name: '東京',
      p_team2_name: null,
      p_match_ids: null,
    });
    expect(client.calls.matches).toBeUndefined();
  });

  test('matchIds でペアを丸ごと置き換える（名前とペアの書き込みは 1 回の RPC だけ）', async () => {
    const client = withRpc(
      createAuthedMockClient(USER, {
        tables: {
          team_matches: [TEAM_ROW],
          matches: [{ data: [{ match_no: 2 }] }, pairRows([{ id: M1, team_match_id: TEAM_ID }, { id: M3 }])],
        },
      }),
      { data: UPDATED },
    );
    mockApiClient.current = client;

    const res = await PUT(...put({ team1Name: '東京', team2Name: '大阪', matchIds: [M1, M3, M1] }));

    expect(res.status).toBe(200);
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith('update_team_match', {
      p_org_id: USER.orgId,
      p_team_match_id: TEAM_ID,
      p_team1_name: '東京',
      p_team2_name: '大阪',
      p_match_ids: [M1, M3],
    });
    // 団体戦・ペアをテーブルに直接書き込まない（別々の書き込みは途中で失敗すると一部だけ変わるため）
    expect(client.calls.team_matches.update).toBeUndefined();
    expect(client.calls.matches.update).toBeUndefined();
  });

  test('検証の後にペアが他の操作で変わった（team_match_pairs_conflict）なら 409', async () => {
    const client = withRpc(
      createAuthedMockClient(USER, {
        tables: { team_matches: [TEAM_ROW], matches: [{ data: [{ match_no: 2 }] }, pairRows([{ id: M1 }])] },
      }),
      { error: { message: 'team_match_pairs_conflict' } },
    );
    mockApiClient.current = client;
    const res = await PUT(...put({ matchIds: [M1] }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.pairsChanged);
  });

  test('RPC が DB エラーなら 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = withRpc(createAuthedMockClient(USER, { tables: { team_matches: [TEAM_ROW] } }), {
      error: { message: 'fail' },
    });
    mockApiClient.current = client;
    const res = await PUT(...put({ team1Name: '東京' }));
    expect(res.status).toBe(500);
    spy.mockRestore();
  });

  test('別の団体戦のペアを指定すると 400 で書き換えない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        team_matches: [TEAM_ROW],
        matches: [{ data: [{ match_no: 2 }] }, pairRows([{ id: M1, team_match_id: TEAM_ID }, { id: M2, team_match_id: OTHER_TEAM }])],
      },
    });
    mockApiClient.current = client;
    const res = await PUT(...put({ matchIds: [M1, M2] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.pairsInOtherTeam);
    expect(client.calls.matches.update).toBeUndefined();
    expect(client.calls.team_matches.update).toBeUndefined();
  });

  test('今のペアと試合番号の違うペアを加えると 400', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        team_matches: [TEAM_ROW],
        matches: [{ data: [{ match_no: 2 }] }, pairRows([{ id: M1, match_no: 3 }])],
      },
    });
    mockApiClient.current = client;
    const res = await PUT(...put({ matchIds: [M1] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.pairsNotInSameMatch);
  });

  test('matchIds を空にすると 400（全部外すのは DELETE）', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { team_matches: [TEAM_ROW], matches: [{ data: [{ match_no: 2 }] }] },
    });
    mockApiClient.current = client;
    const res = await PUT(...put({ matchIds: [] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.noPairs);
  });
});

// 仕様（Issue #258）: 画面で見ていた内容（expected）から変わっていたら，何も変えずに 409 を返す
describe('PUT /api/team-matches/[id]: 保存時の衝突の検知（expected）', () => {
  const EXPECTED = { team1Name: '東京', team2Name: '大阪', matchIds: [M1, M2] };
  const authed = (result: Parameters<typeof withRpc>[1]) =>
    withRpc(createAuthedMockClient(USER, { tables: { team_matches: [TEAM_ROW] } }), result);

  test('見ていた内容を DB 関数に渡し，比較と変更を 1 回の呼び出しで行う', async () => {
    const client = authed({ data: UPDATED });
    mockApiClient.current = client;
    const res = await PUT(...put({ team1Name: '京都', expected: EXPECTED }));
    expect(res.status).toBe(200);
    expect(client.rpc.mock.calls).toEqual([
      [
        'update_team_match_if_unchanged',
        {
          p_org_id: USER.orgId,
          p_team_match_id: TEAM_ID,
          p_team1_name: '京都',
          p_team2_name: null,
          p_match_ids: null,
          p_expected_team1_name: '東京',
          p_expected_team2_name: '大阪',
          p_expected_match_ids: [M1, M2],
        },
      ],
    ]);
  });

  test('ほかの人が先に変えていた（team_match_changed）なら 409 と理由', async () => {
    mockApiClient.current = authed({ error: { message: 'team_match_changed' } });
    const res = await PUT(...put({ team1Name: '京都', expected: EXPECTED }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: TEAM_MATCH_MESSAGES.changedByOthers });
  });

  // ペアの確認に失敗したとき，ほかの人が先に変えていたなら，入力の誤り（400）ではなく衝突（409）として知らせる
  describe('指定したペアの確認に失敗した', () => {
    const TEAM = { data: { id: TEAM_ID, date: DATE, team1_name: '東京', team2_name: '大阪' } };
    /** M2 を指定したが，もう存在しない．current は団体戦に今入っているペア */
    function withMissingPair(current: { data?: unknown; error?: { message: string } }, team = TEAM) {
      const client = withRpc(
        createAuthedMockClient(USER, {
          tables: {
            team_matches: [team],
            matches: [{ data: [{ match_no: 2 }] }, pairRows([{ id: M1, team_match_id: TEAM_ID }]), current],
          },
        }),
        { data: UPDATED },
      );
      mockApiClient.current = client;
      return client;
    }
    const send = (expected?: unknown) => PUT(...put({ team1Name: '京都', matchIds: [M1, M2], expected }));

    test('含まれていたペアが削除されていたら 409（この会のこの団体戦のペアと比べる）', async () => {
      const client = withMissingPair({ data: [{ id: M1 }] });
      const res = await send(EXPECTED);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: TEAM_MATCH_MESSAGES.changedByOthers });
      expect(client.calls.matches.eq.slice(-2)).toEqual([
        ['org_id', USER.orgId],
        ['team_match_id', TEAM_ID],
      ]);
      expect(client.rpc).not.toHaveBeenCalled();
    });

    test('ペアの数が同じでも，別のペアに替わっていたら 409', async () => {
      withMissingPair({ data: [{ id: M1 }, { id: M3 }] });
      expect((await send(EXPECTED)).status).toBe(409);
    });

    test.each(['team1_name', 'team2_name'])('チーム名（%s）が変わっていたら 409', async (column) => {
      withMissingPair({ data: [{ id: M1 }, { id: M2 }] }, { data: { ...TEAM.data, [column]: '奈良' } });
      expect((await send(EXPECTED)).status).toBe(409);
    });

    test('見ていた内容のまま（ペアの順は問わない）なら，入力の誤りとして 400', async () => {
      const client = withMissingPair({ data: [{ id: M1 }] });
      const res = await send({ ...EXPECTED, matchIds: [M1] });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.invalidPairs);
      expect(client.rpc).not.toHaveBeenCalled();

      withMissingPair({ data: [{ id: M3 }, { id: M1 }] });
      expect((await send({ ...EXPECTED, matchIds: [M1, M3] })).status).toBe(400);
    });

    test('expected が無ければ 400', async () => {
      withMissingPair({ data: [{ id: M3 }] });
      const res = await send();
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.invalidPairs);
    });

    test('今のペアの取得に失敗したら 500 で，DB の内部情報を返さない', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const client = withMissingPair({ error: { message: 'db secret' } });
      const res = await send(EXPECTED);
      expect(res.status).toBe(500);
      expect(JSON.stringify(await res.json())).not.toContain('db secret');
      expect(client.rpc).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  test.each<[string, unknown]>([
    ['null', null],
    ['文字列', 'x'],
    ['チーム名が無い', { team2Name: '大阪', matchIds: [M1] }],
    ['チーム名が文字列でない', { ...EXPECTED, team1Name: 1 }],
    ['matchIds が無い', { team1Name: '東京', team2Name: '大阪' }],
    ['matchIds に UUID でない値', { ...EXPECTED, matchIds: ['m1'] }],
  ])('expected の形が不正（%s）なら 400 で，何も変えない', async (_label, expected) => {
    const client = authed({ data: UPDATED });
    mockApiClient.current = client;
    const res = await PUT(...put({ team1Name: '京都', expected }));
    expect(res.status).toBe(400);
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/team-matches/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(...del());
    expect(res.status).toBe(403);
  });

  test('正常時は success．この会の団体戦だけを消す（ペアは触らない）', async () => {
    const client = createAuthedMockClient(USER, { tables: { team_matches: [{ data: [{ id: TEAM_ID }] }] } });
    mockApiClient.current = client;
    const res = await DELETE(...del());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(client.calls.team_matches.eq).toContainEqual(['org_id', USER.orgId]);
    expect(client.calls.matches).toBeUndefined();
  });

  test('他の会・存在しない団体戦なら 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { team_matches: [{ data: [] }] } });
    const res = await DELETE(...del());
    expect(res.status).toBe(404);
  });

  test('ID が UUID の形でなければ 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(...del('abc'));
    expect(res.status).toBe(404);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { team_matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(...del());
    expect(res.status).toBe(500);
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）と，UUID の形でない ID の 404はボディの検証より先に返す
 */
describe('PUT /api/team-matches/[id] のボディの形式', () => {
  function send(raw: string, id = TEAM_ID) {
    return PUT(makeRequest(`http://localhost/api/team-matches/${TEAM_ID}`, { method: 'PUT', body: raw }), { params: Promise.resolve({ id }) });
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ team1Name: '東京' }])],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;

    const res = await send(raw);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    // 認証（memberships の読み取り）以外のテーブルに触れない
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('未認証なら 401，viewer なら 403 を，壊れた JSON でも先に返す', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await send('{"a":')).status).toBe(401);

    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    expect((await send('{"a":')).status).toBe(403);
  });

  test('ID が UUID の形でなければ壊れた JSON でも 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    expect((await send('{"a":', 'not-a-uuid')).status).toBe(404);
  });
});
