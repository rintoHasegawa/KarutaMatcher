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

import { PUT, DELETE } from './route';

const USER = createAuthUser();

// ID は UUID の形（route はパスの ID・選手 ID が UUID の形でないとき 404・400 を返す）
const MATCH_ID = '00000000-0000-4000-8000-0000000000c1';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const OTHER_ORG_PLAYER = '00000000-0000-4000-8000-0000000000f1';

/** players の問い合わせ結果（この会の選手）を作る */
function ownPlayers(...players: Array<{ id: string; rank?: string; deleted?: boolean }>) {
  return {
    data: players.map((p) => ({
      id: p.id,
      rank: p.rank ?? 'C',
      deleted_at: p.deleted ? '2026-01-01T00:00:00Z' : null,
    })),
  };
}

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest(`http://localhost/api/matches/${MATCH_ID}`, init);
}

function putBody(body: Record<string, unknown>): RequestInit {
  return { method: 'PUT', body: JSON.stringify(body) };
}

function makeParams(id = MATCH_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/matches/[id]', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PUT(buildRequest({ method: 'PUT', body: '{}' }), makeParams());
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PUT(buildRequest(putBody({ winner_id: P1 })), makeParams());
    expect(res.status).toBe(403);
  });

  test('更新フィールドがなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildRequest(putBody({})), makeParams());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('更新するフィールドがありません');
  });

  test('正常時は更新結果を返す', async () => {
    const updated = { id: MATCH_ID, winner_id: P1 };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], matches: [{ data: updated }] },
    });
    const res = await PUT(buildRequest(putBody({ winner_id: P1, card_diff: 5 })), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(updated);
  });

  test('対戦が見つからなければ 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], matches: [{ data: null, error: null }] },
    });
    const res = await PUT(buildRequest(putBody({ winner_id: P1 })), makeParams());
    expect(res.status).toBe(404);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PUT(buildRequest(putBody({ winner_id: P1 })), makeParams());
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: 選手変更時の級の補完は，x-org-id のかるた会の選手に絞って参照する．
 */
describe('PUT /api/matches/[id] の級の補完と対象かるた会', () => {
  test('選手変更時，級は x-org-id のかるた会の選手から補完する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P1, rank: 'B' }, { id: P2, rank: 'D' })],
        matches: [{ data: { id: MATCH_ID } }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ player1_id: P1, player2_id: P2 })), makeParams());

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['org_id', USER.orgId]);
    const payload = client.calls.matches.update[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ player1_id: P1, player2_id: P2, player1_rank: 'B', player2_rank: 'D' });
  });

  test('選手を変えない（結果だけの）更新では級を書き込まない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], matches: [{ data: { id: MATCH_ID } }] },
    });
    mockApiClient.current = client;

    await PUT(buildRequest(putBody({ winner_id: P1, card_diff: 3 })), makeParams());

    const payload = client.calls.matches.update[0][0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('player1_rank');
    expect(payload).not.toHaveProperty('player2_rank');
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: 既存の対戦の更新（対戦者・勝者）は，参照する選手が対象かるた会の
 * 選手かを更新より前に検証し，違えば（UUID の形でない場合も含む）400「選手の指定が不正です」．
 * 削除済みの選手は許す．パスの ID が UUID の形でない・0 件のときは 404．
 */
describe('PUT /api/matches/[id] の参照 ID（選手）の検証', () => {
  const INVALID = '選手の指定が不正です';

  test.each([
    ['player1_id', { player1_id: OTHER_ORG_PLAYER, player2_id: P2 }],
    ['player2_id', { player1_id: P1, player2_id: OTHER_ORG_PLAYER }],
    ['winner_id', { winner_id: OTHER_ORG_PLAYER }],
  ])('%s が別の会の選手なら 400 で更新しない', async (_label, body) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 }, { id: P2 })], matches: [{ data: { id: MATCH_ID } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody(body)), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.players.eq).toContainEqual(['org_id', USER.orgId]);
    expect(client.calls.matches?.update).toBeUndefined();
  });

  test('存在しない選手 ID（問い合わせ結果が空）なら 400 で更新しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: [] }], matches: [{ data: { id: MATCH_ID } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ player1_id: P1 })), makeParams());

    expect(res.status).toBe(400);
    expect(client.calls.matches?.update).toBeUndefined();
  });

  test('同じ会の削除済み選手は対戦者・勝者として通り，更新する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P1, rank: 'A', deleted: true }, { id: P2, rank: 'E' })],
        matches: [{ data: { id: MATCH_ID } }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(
      buildRequest(putBody({ player1_id: P1, player2_id: P2, winner_id: P1, card_diff: 2 })),
      makeParams(),
    );

    expect(res.status).toBe(200);
    const payload = client.calls.matches.update[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ player1_id: P1, player2_id: P2, winner_id: P1, player1_rank: 'A' });
  });

  test('winner_id: null（未記録に戻す）は選手の検証対象にせず更新する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: { id: MATCH_ID, winner_id: null } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ winner_id: null, card_diff: null })), makeParams());

    expect(res.status).toBe(200);
    // 参照する選手が無いので players は問い合わせない
    expect(client.calls.players).toBeUndefined();
    const payload = client.calls.matches.update[0][0] as Record<string, unknown>;
    expect(payload.winner_id).toBeNull();
  });

  test.each([
    ['player1_id', { player1_id: 'not-a-uuid' }],
    ['player2_id', { player2_id: 'not-a-uuid' }],
    ['winner_id', { winner_id: 'not-a-uuid' }],
    ['player1_id（数値）', { player1_id: 1 }],
    ['player1_id（null）', { player1_id: null }],
  ])('%s が UUID の形でないなら 400 で，選手の問い合わせも更新もしない', async (_label, body) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], matches: [{ data: { id: MATCH_ID } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody(body)), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.players).toBeUndefined();
    expect(client.calls.matches?.update).toBeUndefined();
  });

  test('選手の問い合わせでエラーなら 500 で更新しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'fail' } }], matches: [{ data: { id: MATCH_ID } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ winner_id: P1 })), makeParams());

    expect(res.status).toBe(500);
    expect(client.calls.matches?.update).toBeUndefined();
  });

  test('パスの ID が UUID の形でないなら 404 で DB に問い合わせない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], matches: [{ data: { id: MATCH_ID } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ winner_id: P1 })), makeParams('not-a-uuid'));

    expect(res.status).toBe(404);
    expect(client.calls.players).toBeUndefined();
    expect(client.calls.matches).toBeUndefined();
  });

  test('別の会の対戦 ID（id と org_id の絞り込みで 0 件）なら 404', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], matches: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ winner_id: P1 })), makeParams());

    expect(res.status).toBe(404);
    expect(client.calls.matches.eq).toContainEqual(['id', MATCH_ID]);
    expect(client.calls.matches.eq).toContainEqual(['org_id', USER.orgId]);
  });
});

describe('DELETE /api/matches/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(403);
  });

  test('正常時は success を返す', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [{ id: MATCH_ID }], error: null }] },
    });
    mockApiClient.current = client;
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(client.calls.matches.eq).toContainEqual(['id', MATCH_ID]);
    expect(client.calls.matches.eq).toContainEqual(['org_id', USER.orgId]);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(500);
  });

  test.each([
    ['削除結果が空配列', []],
    ['削除結果が null', null],
  ])('別の会の対戦 ID・存在しない ID（%s）なら 404', async (_label, data) => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data, error: null }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(404);
  });

  test('パスの ID が UUID の形でないなら 404 で DB に問い合わせない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [{ id: MATCH_ID }] }] },
    });
    mockApiClient.current = client;
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams('m1'));
    expect(res.status).toBe(404);
    expect(client.calls.matches).toBeUndefined();
  });
});
