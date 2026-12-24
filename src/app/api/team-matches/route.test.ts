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

import { GET, POST } from './route';

const USER = createAuthUser();
const URL = 'http://localhost/api/team-matches';
const DATE = '2026-04-01';
const M1 = '00000000-0000-4000-8000-0000000000c1';
const M2 = '00000000-0000-4000-8000-0000000000c2';
const OTHER_TEAM = '00000000-0000-4000-8000-0000000000d9';

function postBody(body: Record<string, unknown>) {
  return makeRequest(URL, { method: 'POST', body: JSON.stringify(body) });
}

const VALID = { date: DATE, matchNo: 2, team1Name: ' 東京 ', team2Name: '大阪', matchIds: [M1, M2] };

/** checkTeamPairs の問い合わせ結果（この会の対戦） */
function pairRows(rows: Array<{ id: string; date?: string; match_no?: number; team_match_id?: string | null }>) {
  return {
    data: rows.map((r) => ({ date: DATE, match_no: 2, team_match_id: null, ...r })),
  };
}

type RpcClient = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

/** 団体戦の DB 関数（create_team_match）の結果を返す rpc を足す */
function withRpc(client: MockSupabaseClient, result: { data?: unknown; error?: unknown } = {}): RpcClient {
  const c = client as RpcClient;
  c.rpc = vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
  return c;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/team-matches', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(makeRequest(URL));
    expect(res.status).toBe(401);
  });

  test('viewer でも取得でき，この会の団体戦に絞り込む', async () => {
    const client = createAuthedMockClient({ ...USER, role: 'viewer' }, {
      tables: { team_matches: [{ data: [{ id: 't1' }] }] },
    });
    mockApiClient.current = client;
    const res = await GET(makeRequest(`${URL}?date_from=2026-01-01&date_to=2026-12-31`));
    expect(res.status).toBe(200);
    expect(client.calls.team_matches.eq).toContainEqual(['org_id', USER.orgId]);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { team_matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET(makeRequest(URL));
    expect(res.status).toBe(500);
  });
});

describe('POST /api/team-matches', () => {
  test('viewer は 403 で何も書き込まない', async () => {
    const client = createAuthedMockClient({ ...USER, role: 'viewer' });
    mockApiClient.current = client;
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(403);
    expect(client.calls.team_matches).toBeUndefined();
  });

  test.each([
    ['日付なし', { date: undefined }],
    ['試合番号が 0', { matchNo: 0 }],
    ['試合番号が小数', { matchNo: 1.5 }],
  ])('%s なら 400', async (_label, override) => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(postBody({ ...VALID, ...override }));
    expect(res.status).toBe(400);
  });

  test.each([
    ['チーム A が空', { team1Name: '  ' }],
    ['チーム B が 51 文字', { team2Name: 'あ'.repeat(51) }],
    ['チーム名が文字列でない', { team1Name: 1 }],
  ])('%s なら 400（チーム名のメッセージ）', async (_label, override) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(postBody({ ...VALID, ...override }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.invalidTeamName);
    expect(client.calls.team_matches).toBeUndefined();
  });

  test('ペアが 0 組なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(postBody({ ...VALID, matchIds: [] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.noPairs);
  });

  test('ペアの ID が UUID の形でなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(postBody({ ...VALID, matchIds: ['x'] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.invalidPairs);
  });

  test('別の会の対戦・存在しない対戦が混ざると（問い合わせで返らない）400 で団体戦を作らない', async () => {
    const client = createAuthedMockClient(USER, { tables: { matches: [pairRows([{ id: M1 }])] } });
    mockApiClient.current = client;
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.invalidPairs);
    expect(client.calls.matches.eq).toContainEqual(['org_id', USER.orgId]);
    expect(client.calls.team_matches).toBeUndefined();
  });

  test('試合番号の違うペアが混ざると 400', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [pairRows([{ id: M1 }, { id: M2, match_no: 3 }])] },
    });
    mockApiClient.current = client;
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.pairsNotInSameMatch);
  });

  test('指定した日付・試合番号とペアの試合番号が違うと 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [pairRows([{ id: M1, match_no: 5 }, { id: M2, match_no: 5 }])] },
    });
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.pairsNotInSameMatch);
  });

  test('別の団体戦に入っているペアが混ざると 400', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [pairRows([{ id: M1 }, { id: M2, team_match_id: OTHER_TEAM }])] },
    });
    mockApiClient.current = client;
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.pairsInOtherTeam);
    expect(client.calls.team_matches).toBeUndefined();
  });

  test('正常時は 201．チーム名を整え，団体戦の作成とペアの付け替えを 1 回の RPC で行う', async () => {
    const team = { id: 'team-1', date: DATE, team1_name: '東京', team2_name: '大阪' };
    const client = withRpc(
      createAuthedMockClient(USER, { tables: { matches: [pairRows([{ id: M1 }, { id: M2 }])] } }),
      { data: team },
    );
    mockApiClient.current = client;

    const res = await POST(postBody(VALID));

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(team);
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith('create_team_match', {
      p_org_id: USER.orgId,
      p_date: DATE,
      p_team1_name: '東京',
      p_team2_name: '大阪',
      p_match_ids: [M1, M2],
    });
    // 団体戦・ペアをテーブルに直接書き込まない（途中で失敗すると一部だけ変わるため）
    expect(client.calls.team_matches).toBeUndefined();
    expect(client.calls.matches.update).toBeUndefined();
  });

  test('1 組だけでも作れる．重複した ID は 1 つにまとめる', async () => {
    const client = withRpc(createAuthedMockClient(USER, { tables: { matches: [pairRows([{ id: M1 }])] } }), {
      data: { id: 'team-1' },
    });
    mockApiClient.current = client;
    const res = await POST(postBody({ ...VALID, matchIds: [M1, M1] }));
    expect(res.status).toBe(201);
    expect(client.rpc).toHaveBeenCalledWith('create_team_match', expect.objectContaining({ p_match_ids: [M1] }));
  });

  test('検証の後にペアが他の操作で変わった（team_match_pairs_conflict）なら 409', async () => {
    const client = withRpc(
      createAuthedMockClient(USER, { tables: { matches: [pairRows([{ id: M1 }, { id: M2 }])] } }),
      { error: { message: 'team_match_pairs_conflict' } },
    );
    mockApiClient.current = client;
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(TEAM_MATCH_MESSAGES.pairsChanged);
    // 失敗時に後から取り消す書き込みはしない（RPC の中で全体が取り消される）
    expect(client.calls.team_matches).toBeUndefined();
  });

  test('RPC が DB エラーなら 500（DB のエラー文は返さない）', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = withRpc(
      createAuthedMockClient(USER, { tables: { matches: [pairRows([{ id: M1 }, { id: M2 }])] } }),
      { error: { message: 'violates foreign key constraint' } },
    );
    mockApiClient.current = client;
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('foreign key');
    spy.mockRestore();
  });

  test('ペアの検証で 400 のときは RPC を呼ばない', async () => {
    const client = withRpc(
      createAuthedMockClient(USER, { tables: { matches: [pairRows([{ id: M1 }, { id: M2, match_no: 3 }])] } }),
    );
    mockApiClient.current = client;
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(400);
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

/**
 * 期待（入力検証）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」．
 * 日付が未指定・文字列でなければ 400「日付は必須です」，形式違い・実在しない日付は 400「日付の形式が不正です」．
 * いずれも DB に問い合わせず，団体戦もペアも書き込まない
 */
describe('POST /api/team-matches の入力検証', () => {
  function rawRequest(raw: string) {
    return makeRequest(URL, { method: 'POST', body: raw });
  }

  /** 認証（memberships）以外のテーブルに触れていない */
  function expectNoDbAccess(client: ReturnType<typeof createAuthedMockClient>) {
    expect(Object.keys(client.calls).filter((t) => t !== 'memberships')).toEqual([]);
  }

  test.each([
    ['壊れた JSON', '{"date":'],
    ['null', 'null'],
    ['配列', '[]'],
    ['数値', '1'],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(rawRequest(raw));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    expectNoDbAccess(client);
  });

  test.each([
    ['スラッシュ区切り', '2026/04/01'],
    ['存在しない日付', '2026-02-31'],
    ['ゼロ埋めなし', '2026-4-1'],
  ])('日付が %s なら 400「日付の形式が不正です」で書き込まない', async (_label, date) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(postBody({ ...VALID, date }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付の形式が不正です');
    expectNoDbAccess(client);
  });

  test.each([
    ['未指定', undefined],
    ['数値', 20260401],
  ])('日付が %s なら 400「日付は必須です」で書き込まない', async (_label, date) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await POST(postBody({ ...VALID, date }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付は必須です');
    expectNoDbAccess(client);
  });
});

/** 期待: 日付の絞り込みが実在する YYYY-MM-DD でなければ 400 で DB に問い合わせない．空文字は絞り込みなし */
describe('GET /api/team-matches の日付の絞り込みの検証', () => {
  test.each([
    ['日付の形でない date_from', 'date_from=abc'],
    ['実在しない date_from', 'date_from=2026-02-31'],
    ['0 年の date_from', 'date_from=0000-01-01'],
    ['ゼロ埋めなしの date_from', 'date_from=2026-4-1'],
    ['日付の形でない date_to', 'date_to=abc'],
    ['実在しない date_to', 'date_to=2026-02-31'],
    ['0 年の date_to', 'date_to=0000-01-01'],
    ['ゼロ埋めなしの date_to', 'date_to=2026-4-1'],
  ])('%s は 400', async (_label, query) => {
    const client = createAuthedMockClient(USER, { tables: { team_matches: [{ data: [] }] } });
    mockApiClient.current = client;

    const res = await GET(makeRequest(`http://localhost/api/team-matches?${query}`));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付の形式が不正です');
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('空文字は絞り込みなしとして扱う', async () => {
    const client = createAuthedMockClient(USER, { tables: { team_matches: [{ data: [] }] } });
    mockApiClient.current = client;

    const res = await GET(makeRequest('http://localhost/api/team-matches?date_from=&date_to='));

    expect(res.status).toBe(200);
    expect(client.calls.team_matches.gte ?? []).toEqual([]);
    expect(client.calls.team_matches.lte ?? []).toEqual([]);
  });
});
