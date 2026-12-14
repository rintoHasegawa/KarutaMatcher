import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { makeRequest } from '@/test-utils/request';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { GET, POST } from './route';

const USER = createAuthUser();

function buildRequest(url: string, init?: RequestInit): NextRequest {
  return makeRequest(url, init);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/matches', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest('http://localhost/api/matches'));
    expect(res.status).toBe(401);
  });

  test('対戦履歴を返す', async () => {
    const matches = [{ id: 'm1', date: '2026-04-01', match_no: 1 }];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: matches }] },
    });
    const res = await GET(buildRequest('http://localhost/api/matches'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(matches);
  });

  test('日付フィルタ付きでも 200', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [] }] },
    });
    const res = await GET(
      buildRequest('http://localhost/api/matches?date_from=2026-01-01&date_to=2026-12-31'),
    );
    expect(res.status).toBe(200);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET(buildRequest('http://localhost/api/matches'));
    expect(res.status).toBe(500);
  });

  // Issue #165: 同じ試合の中のペアの順序が読み込むたびに入れ替わらないよう，
  // 日付・試合番号の降順に加えて id の昇順で並びを固定する
  test('日付降順 → 試合番号降順 → id 昇順の順に並べ替えを指定する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [] }] },
    });
    mockApiClient.current = client;
    const res = await GET(buildRequest('http://localhost/api/matches'));
    expect(res.status).toBe(200);
    expect(client.calls['matches'].order).toEqual([
      ['date', { ascending: false }],
      ['match_no', { ascending: false }],
      ['id', { ascending: true }],
    ]);
  });
});

describe('POST /api/matches', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({ date: '2026-04-01', matchNo: 1, pairs: [] }),
      }),
    );
    expect(res.status).toBe(403);
  });

  test('日付がなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({ matchNo: 1, pairs: [{ player1Id: 'a', player2Id: 'b' }] }),
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付は必須です');
  });

  test('試合番号が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({ date: '2026-04-01', matchNo: 0, pairs: [{ player1Id: 'a', player2Id: 'b' }] }),
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('試合番号が不正です');
  });

  test('ペアが空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({ date: '2026-04-01', matchNo: 1, pairs: [] }),
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('ペアデータは必須です');
  });

  test('正常時は 201 で作成された対戦を返す（rank 指定済みで players 参照なし）', async () => {
    const created = [{ id: 'm1' }];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: created }] },
    });
    const res = await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B' }],
        }),
      }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(created);
  });

  test('insert エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'insert fail' } }] },
    });
    const res = await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B' }],
        }),
      }),
    );
    expect(res.status).toBe(500);
  });

  test('insert ペイロードに org_id / date / match_no / updated_by が組み込まれる', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 3,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B', note: 'メモ' }],
        }),
      }),
    );

    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      org_id: 'org-1',
      date: '2026-04-01',
      match_no: 3,
      player1_id: 'a',
      player2_id: 'b',
      player1_rank: 'A',
      player2_rank: 'B',
      note: 'メモ',
      updated_by: 'user-1',
    });
  });

  test('note 省略時は空文字が補完される', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B' }],
        }),
      }),
    );

    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0].note).toBe('');
  });

  test('rank 未指定なら players から取得して補完する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [{ data: [{ id: 'a', rank: 'C' }, { id: 'b', rank: 'D' }] }],
        matches: [{ data: [{ id: 'm1' }] }],
      },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b' }],
        }),
      }),
    );

    // players テーブルが rank 取得のために参照される
    expect(client.calls.players?.select).toBeDefined();
    // 級の補完は x-org-id のかるた会の選手に絞る（SPEC_02「マルチテナント」）
    expect(client.calls.players.eq).toContainEqual(['org_id', USER.orgId]);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0].player1_rank).toBe('C');
    expect(inserted[0].player2_rank).toBe('D');
  });

  test('rank が players にも無い場合は F にフォールバックする', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [{ data: [] }],
        matches: [{ data: [{ id: 'm1' }] }],
      },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b' }],
        }),
      }),
    );

    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0].player1_rank).toBe('F');
    expect(inserted[0].player2_rank).toBe('F');
  });

  test('restPlayerId 指定時は match_rests に休み選手を記録する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [{ id: 'm1' }] }],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B' }],
          restPlayerId: 'rest-1',
        }),
      }),
    );

    expect(client.calls.match_rests?.upsert).toBeDefined();
    const restUpsert = client.calls.match_rests.upsert[0][0] as Record<string, unknown>;
    expect(restUpsert).toMatchObject({
      org_id: 'org-1',
      date: '2026-04-01',
      match_no: 1,
      player_id: 'rest-1',
      updated_by: 'user-1',
    });
    // 1 試合 1 休みの UNIQUE 制約に合わせて衝突キーを指定する
    expect(client.calls.match_rests.upsert[0][1]).toEqual({
      onConflict: 'org_id,date,match_no',
    });
  });

  test('休み記録は upsert 1 回のみで、insert/delete による二重登録をしない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [{ id: 'm1' }] }],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B' }],
          restPlayerId: 'rest-1',
        }),
      }),
    );

    // 途中挿入で既存の休みが残っていても UNIQUE 違反にならないよう upsert で置換する。
    // insert / delete は使わない（二重登録・非原子的な削除挿入を避ける）。
    expect(client.calls.match_rests.upsert).toHaveLength(1);
    expect(client.calls.match_rests.insert).toBeUndefined();
    expect(client.calls.match_rests.delete).toBeUndefined();
  });

  test('match_rests への記録失敗時は 500', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [{ id: 'm1' }] }], // 本体 insert は成功
        match_rests: [{ data: null, error: { message: 'rest insert fail' } }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B' }],
          restPlayerId: 'rest-1',
        }),
      }),
    );

    expect(res.status).toBe(500);
  });

  test('restPlayerId 未指定なら match_rests には書き込まない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B' }],
        }),
      }),
    );

    expect(client.calls.match_rests).toBeUndefined();
  });

  test('shiftExisting 指定で既存試合があれば match_no を +1 ずらす', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [
          { data: [{ match_no: 1 }] }, // 既存チェック（指定 matchNo が存在）
          { data: [{ id: 'x1', match_no: 1 }, { id: 'x2', match_no: 2 }] }, // ずらし対象
          { data: null, error: null }, // update x1
          { data: null, error: null }, // update x2
          { data: [{ id: 'm1' }] }, // 本体 insert
        ],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B' }],
          shiftExisting: true,
        }),
      }),
    );

    expect(res.status).toBe(201);
    // 既存 2 行に対して update が呼ばれ、いずれも match_no + 1 になっている
    const updates = client.calls.matches.update ?? [];
    expect(updates.length).toBe(2);
    const newNos = updates.map((args) => (args[0] as { match_no: number }).match_no).sort();
    expect(newNos).toEqual([2, 3]);
  });

  test('shiftExisting でも既存試合がなければ ずらし処理をしない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [
          { data: [] }, // 既存チェック: 該当なし
          { data: [{ id: 'm1' }] }, // 本体 insert
        ],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest('http://localhost/api/matches', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-04-01',
          matchNo: 5,
          pairs: [{ player1Id: 'a', player2Id: 'b', player1Rank: 'A', player2Rank: 'B' }],
          shiftExisting: true,
        }),
      }),
    );

    expect(res.status).toBe(201);
    expect(client.calls.matches.update).toBeUndefined();
  });
});
