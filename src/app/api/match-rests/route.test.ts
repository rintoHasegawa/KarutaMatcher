// @vitest-environment node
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

import { GET, PUT, DELETE } from './route';

const USER = createAuthUser();

// 選手 ID は UUID の形（route は UUID の形でない ID を 400 で弾く）
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const OTHER_ORG_PLAYER = '00000000-0000-4000-8000-0000000000f1';

/** players の問い合わせ結果（この会の選手）を作る */
function ownPlayers(...players: Array<{ id: string; deleted?: boolean }>) {
  return {
    data: players.map((p) => ({
      id: p.id,
      rank: 'C',
      deleted_at: p.deleted ? '2026-01-01T00:00:00Z' : null,
    })),
  };
}

function buildRequest(url: string): NextRequest {
  return makeRequest(url);
}

function buildBodyRequest(method: 'PUT' | 'DELETE', body: unknown): NextRequest {
  return makeRequest('http://localhost/api/match-rests', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/match-rests', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest('http://localhost/api/match-rests'));
    expect(res.status).toBe(401);
  });

  test('休み履歴を返す', async () => {
    const rests = [{ player_id: 'p1', date: '2026-04-01', match_no: 1 }];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: rests }] },
    });
    const res = await GET(buildRequest('http://localhost/api/match-rests'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(rests);
  });

  test('date_from で，自分の会の休みをその日以降に絞り込む', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: [] }] },
    });
    mockApiClient.current = client;
    const res = await GET(buildRequest('http://localhost/api/match-rests?date_from=2026-01-01'));
    expect(res.status).toBe(200);
    expect(client.calls.match_rests.eq).toEqual([['org_id', USER.orgId]]);
    expect(client.calls.match_rests.gte).toEqual([['date', '2026-01-01']]);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET(buildRequest('http://localhost/api/match-rests'));
    expect(res.status).toBe(500);
  });
});

describe('PUT /api/match-rests', () => {
  const validBody = { date: '2026-04-01', matchNo: 1, playerId: P1 };

  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PUT(buildBodyRequest('PUT', validBody));
    expect(res.status).toBe(401);
  });

  test('viewer（書き込み権限なし）は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PUT(buildBodyRequest('PUT', validBody));
    expect(res.status).toBe(403);
  });

  test('date が空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, date: '' }));
    expect(res.status).toBe(400);
  });

  test('date が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { matchNo: 1, playerId: P1 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が 0 なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, matchNo: 0 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が負数なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, matchNo: -2 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が非整数なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, matchNo: 1.5 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { date: '2026-04-01', playerId: P1 }));
    expect(res.status).toBe(400);
  });

  test('playerId が空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, playerId: '' }));
    expect(res.status).toBe(400);
  });

  test('playerId が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { date: '2026-04-01', matchNo: 1 }));
    expect(res.status).toBe(400);
  });

  test('正常時は単一 upsert で登録し success を返す', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 }, { id: P2 })], match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    const res = await PUT(buildBodyRequest('PUT', validBody));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    const calls = client.calls.match_rests;
    // 原子性確保のため delete → insert ではなく単一 upsert で行う
    expect(calls.delete).toBeUndefined();
    expect(calls.insert).toBeUndefined();
    expect(calls.upsert).toHaveLength(1);
    // upsert のペイロードに org_id / date / match_no / player_id が含まれる
    const upsertPayload = calls.upsert[0][0] as Record<string, unknown>;
    expect(upsertPayload).toMatchObject({
      org_id: USER.orgId,
      date: '2026-04-01',
      match_no: 1,
      player_id: P1,
    });
  });

  test('1 試合 1 休みの UNIQUE 制約に合わせて onConflict を指定する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 }, { id: P2 })], match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    await PUT(buildBodyRequest('PUT', validBody));

    // (org_id, date, match_no) の衝突時に既存行を置換する
    expect(client.calls.match_rests.upsert[0][1]).toEqual({
      onConflict: 'org_id,date,match_no',
    });
  });

  test('upsert ペイロードに updated_by（セッションの user）が含まれる', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 }, { id: P2 })], match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    await PUT(buildBodyRequest('PUT', validBody));

    // 最終編集者としてセッションの userId が記録される（body 由来ではない）
    const payload = client.calls.match_rests.upsert[0][0] as Record<string, unknown>;
    expect(payload.updated_by).toBe(USER.id);
  });

  test('org_id はセッション由来で、body の org_id は無視される（org スコープ）', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 }, { id: P2 })], match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    // body に偽の org_id / updated_by を混入させても採用されないこと
    await PUT(
      buildBodyRequest('PUT', {
        ...validBody,
        org_id: 'evil-org',
        updated_by: 'evil-user',
      }),
    );

    const payload = client.calls.match_rests.upsert[0][0] as Record<string, unknown>;
    expect(payload.org_id).toBe(USER.orgId);
    expect(payload.org_id).not.toBe('evil-org');
    expect(payload.updated_by).toBe(USER.id);
    expect(payload.updated_by).not.toBe('evil-user');
  });

  test('別選手への変更でも delete を挟まず単一 upsert で置換する（原子性）', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 }, { id: P2 })], match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    // 既存の休み（p1）がある試合に別選手（p2）を設定するケースを想定
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, playerId: P2 }));

    expect(res.status).toBe(200);
    // 置換は upsert 1 回のみで表現され、delete/insert の 2 操作は行わない
    expect(client.calls.match_rests.delete).toBeUndefined();
    expect(client.calls.match_rests.insert).toBeUndefined();
    expect(client.calls.match_rests.upsert).toHaveLength(1);
    const payload = client.calls.match_rests.upsert[0][0] as Record<string, unknown>;
    expect(payload.player_id).toBe(P2);
  });

  test('upsert で DB エラーなら 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P1 })],
        match_rests: [{ data: null, error: { message: 'fail' } }],
      },
    });
    const res = await PUT(buildBodyRequest('PUT', validBody));
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/match-rests', () => {
  const validBody = { date: '2026-04-01', matchNo: 1 };

  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await DELETE(buildBodyRequest('DELETE', validBody));
    expect(res.status).toBe(401);
  });

  test('viewer（書き込み権限なし）は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(buildBodyRequest('DELETE', validBody));
    expect(res.status).toBe(403);
  });

  test('date が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { matchNo: 1 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が 0 なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { ...validBody, matchNo: 0 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が負数なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { ...validBody, matchNo: -1 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が非整数なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { ...validBody, matchNo: 2.3 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { date: '2026-04-01' }));
    expect(res.status).toBe(400);
  });

  test('正常時は該当 (date, matchNo) を削除し success を返す', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    const res = await DELETE(buildBodyRequest('DELETE', validBody));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(client.calls.match_rests.delete).toHaveLength(1);
  });

  test('org スコープ（org_id, date, match_no）で絞り込んで削除する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    await DELETE(buildBodyRequest('DELETE', validBody));

    const eqArgs = client.calls.match_rests.eq.map((a) => a[0]);
    expect(eqArgs).toContain('org_id');
    expect(eqArgs).toContain('date');
    expect(eqArgs).toContain('match_no');
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildBodyRequest('DELETE', validBody));
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: 休みの選手 ID は対象かるた会の削除されていない選手かを
 * 書き込みより前に検証し，違えば（UUID の形でない場合も含む）400「選手の指定が不正です」．
 */
describe('PUT /api/match-rests の参照 ID（選手）の検証', () => {
  const INVALID = '選手の指定が不正です';
  const body = { date: '2026-04-01', matchNo: 1 };

  test.each([
    ['別の会の選手（この会の問い合わせで返らない）', OTHER_ORG_PLAYER, [ownPlayers({ id: P1 })]],
    ['存在しない選手（問い合わせ結果が空）', P1, [{ data: [] }]],
    ['同じ会の削除済み選手', P1, [ownPlayers({ id: P1, deleted: true })]],
  ])('%s なら 400 で upsert しない', async (_label, playerId, players) => {
    const client = createAuthedMockClient(USER, {
      tables: { players, match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildBodyRequest('PUT', { ...body, playerId }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.players.eq).toContainEqual(['org_id', USER.orgId]);
    expect(client.calls.match_rests).toBeUndefined();
  });

  test.each([
    ['UUID の形でない文字列', 'not-a-uuid'],
    ['数値', 123],
  ])('playerId が %s なら 400 で，選手の問い合わせも upsert もしない', async (_label, playerId) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildBodyRequest('PUT', { ...body, playerId }));

    expect(res.status).toBe(400);
    expect(client.calls.players).toBeUndefined();
    expect(client.calls.match_rests).toBeUndefined();
  });

  test('選手の問い合わせでエラーなら 500 で upsert しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'fail' } }], match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildBodyRequest('PUT', { ...body, playerId: P1 }));

    expect(res.status).toBe(500);
    expect(client.calls.match_rests).toBeUndefined();
  });
});

/**
 * 期待（入力検証）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」．
 * 日付が未指定・文字列でなければ 400「日付は必須です」，形式違い・実在しない日付は 400「日付の形式が不正です」．
 * いずれも DB に問い合わせず，書き込みもしない
 */
describe('PUT / DELETE /api/match-rests の入力検証', () => {
  function rawRequest(method: 'PUT' | 'DELETE', raw: string): NextRequest {
    return makeRequest('http://localhost/api/match-rests', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: raw,
    });
  }

  /** 認証（memberships）以外のテーブルに触れていない */
  function expectNoDbAccess(client: ReturnType<typeof createAuthedMockClient>) {
    expect(Object.keys(client.calls).filter((t) => t !== 'memberships')).toEqual([]);
  }

  const handlers = { PUT, DELETE } as const;
  const validBodies = {
    PUT: { date: '2026-04-01', matchNo: 1, playerId: P1 },
    DELETE: { date: '2026-04-01', matchNo: 1 },
  } as const;

  describe.each(['PUT', 'DELETE'] as const)('%s', (method) => {
    test.each([
      ['壊れた JSON', '{"date":'],
      ['null', 'null'],
      ['配列', '[{"date":"2026-04-01","matchNo":1}]'],
      ['数値', '1'],
    ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
      const client = createAuthedMockClient(USER);
      mockApiClient.current = client;
      const res = await handlers[method](rawRequest(method, raw));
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
      const res = await handlers[method](buildBodyRequest(method, { ...validBodies[method], date }));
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
      const res = await handlers[method](buildBodyRequest(method, { ...validBodies[method], date }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe('日付は必須です');
      expectNoDbAccess(client);
    });
  });

  test('PUT: うるう年の 2/29 は正しい日付として登録できる', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    const res = await PUT(buildBodyRequest('PUT', { ...validBodies.PUT, date: '2028-02-29' }));
    expect(res.status).toBe(200);
    expect((client.calls.match_rests.upsert[0][0] as Record<string, unknown>).date).toBe('2028-02-29');
  });
});

/** 期待: 日付の絞り込みが実在する YYYY-MM-DD でなければ 400 で DB に問い合わせない．空文字は絞り込みなし */
describe('GET /api/match-rests の日付の絞り込みの検証', () => {
  test.each([
    ['日付の形でない date_from', 'date_from=abc'],
    ['実在しない date_from', 'date_from=2026-02-31'],
    ['0 年の date_from', 'date_from=0000-01-01'],
    ['ゼロ埋めなしの date_from', 'date_from=2026-4-1'],
  ])('%s は 400', async (_label, query) => {
    const client = createAuthedMockClient(USER, { tables: { match_rests: [{ data: [] }] } });
    mockApiClient.current = client;

    const res = await GET(makeRequest(`http://localhost/api/match-rests?${query}`));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付の形式が不正です');
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('空文字は絞り込みなしとして扱う', async () => {
    const client = createAuthedMockClient(USER, { tables: { match_rests: [{ data: [] }] } });
    mockApiClient.current = client;

    const res = await GET(makeRequest('http://localhost/api/match-rests?date_from='));

    expect(res.status).toBe(200);
    expect(client.calls.match_rests.gte ?? []).toEqual([]);
    expect(client.calls.match_rests.lte ?? []).toEqual([]);
  });
});
