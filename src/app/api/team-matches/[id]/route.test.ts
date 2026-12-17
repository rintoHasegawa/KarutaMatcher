import { beforeEach, describe, expect, test, vi } from 'vitest';

import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { makeRequest } from '@/test-utils/request';
import { createAuthedMockClient, createAuthUser, createMockSupabaseClient } from '@/test-utils/supabase-mock';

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
const UPDATED = { data: { id: TEAM_ID, date: DATE, team1_name: '東京', team2_name: '大阪' } };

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
    const client = createAuthedMockClient(USER, { tables: { team_matches: [{ data: null }] } });
    mockApiClient.current = client;
    const res = await PUT(...put({ team1Name: '東京' }));
    expect(res.status).toBe(404);
    expect(client.calls.team_matches.eq).toContainEqual(['org_id', USER.orgId]);
    expect(client.calls.team_matches.update).toBeUndefined();
  });

  test('名前だけの変更ではペアを書き換えない', async () => {
    const client = createAuthedMockClient(USER, { tables: { team_matches: [TEAM_ROW, UPDATED] } });
    mockApiClient.current = client;
    const res = await PUT(...put({ team1Name: ' 東京 ' }));
    expect(res.status).toBe(200);
    expect(client.calls.team_matches.update[0][0]).toMatchObject({ team1_name: '東京', updated_by: USER.id });
    expect(client.calls.matches).toBeUndefined();
  });

  test('matchIds でペアを丸ごと置き換える（加えるペアを付け，外れたペアを個人戦に戻す）', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        team_matches: [TEAM_ROW, UPDATED],
        matches: [
          { data: [{ match_no: 2 }] },
          pairRows([{ id: M1, team_match_id: TEAM_ID }, { id: M3 }]),
          { data: null },
          { data: null },
        ],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(...put({ team1Name: '東京', team2Name: '大阪', matchIds: [M1, M3] }));

    expect(res.status).toBe(200);
    const updates = client.calls.matches.update.map((args) => args[0]);
    expect(updates).toContainEqual(expect.objectContaining({ team_match_id: TEAM_ID }));
    expect(updates).toContainEqual(expect.objectContaining({ team_match_id: null }));
    // 外すのは指定に含まれないペアだけ
    const notArgs = client.calls.matches.not?.[0];
    expect(notArgs?.[0]).toBe('id');
    expect(String(notArgs?.[2])).toContain(M1);
    expect(String(notArgs?.[2])).toContain(M3);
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
