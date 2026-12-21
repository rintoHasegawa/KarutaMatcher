import { beforeEach, describe, expect, test, vi } from 'vitest';

import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { makeRequest } from '@/test-utils/request';
import { createAuthedMockClient, createAuthUser, createMockSupabaseClient } from '@/test-utils/supabase-mock';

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

  test('正常時は 201．チーム名を整えて作り，ペアの team_match_id を付ける', async () => {
    const team = { id: 'team-1', date: DATE, team1_name: '東京', team2_name: '大阪' };
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [pairRows([{ id: M1 }, { id: M2 }]), { data: null }],
        team_matches: [{ data: team }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(postBody(VALID));

    expect(res.status).toBe(201);
    expect(client.calls.team_matches.insert[0][0]).toMatchObject({
      org_id: USER.orgId,
      date: DATE,
      team1_name: '東京',
      team2_name: '大阪',
      updated_by: USER.id,
    });
    expect(client.calls.matches.update[0][0]).toMatchObject({ team_match_id: 'team-1' });
    expect(client.calls.matches.in).toContainEqual(['id', [M1, M2]]);
    expect(client.calls.team_matches.delete).toBeUndefined();
  });

  test('1 組だけでも作れる．重複した ID は 1 つにまとめる', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [pairRows([{ id: M1 }]), { data: null }], team_matches: [{ data: { id: 'team-1' } }] },
    });
    mockApiClient.current = client;
    const res = await POST(postBody({ ...VALID, matchIds: [M1, M1] }));
    expect(res.status).toBe(201);
    expect(client.calls.matches.in).toContainEqual(['id', [M1]]);
  });

  test('ペアの付け替えに失敗したら団体戦を消して 500', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [pairRows([{ id: M1 }, { id: M2 }]), { data: null, error: { message: 'fail' } }],
        team_matches: [{ data: { id: 'team-1' } }, { data: null }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(500);
    expect(client.calls.team_matches.delete).toHaveLength(1);
    expect(client.calls.team_matches.eq).toContainEqual(['id', 'team-1']);
  });

  test('団体戦の作成に失敗したら 500 でペアを書き換えない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [pairRows([{ id: M1 }, { id: M2 }])],
        team_matches: [{ data: null, error: { message: 'fail' } }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(postBody(VALID));
    expect(res.status).toBe(500);
    expect(client.calls.matches.update).toBeUndefined();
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
