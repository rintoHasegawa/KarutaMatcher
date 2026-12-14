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

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/matches/m1', init);
}

function makeParams(id = 'm1') {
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
    const res = await PUT(
      buildRequest({ method: 'PUT', body: JSON.stringify({ winner_id: 'p1' }) }),
      makeParams(),
    );
    expect(res.status).toBe(403);
  });

  test('更新フィールドがなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildRequest({ method: 'PUT', body: JSON.stringify({}) }), makeParams());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('更新するフィールドがありません');
  });

  test('正常時は更新結果を返す', async () => {
    const updated = { id: 'm1', winner_id: 'p1' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: updated }] },
    });
    const res = await PUT(
      buildRequest({ method: 'PUT', body: JSON.stringify({ winner_id: 'p1', card_diff: 5 }) }),
      makeParams(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(updated);
  });

  test('対戦が見つからなければ 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: null }] },
    });
    const res = await PUT(
      buildRequest({ method: 'PUT', body: JSON.stringify({ winner_id: 'p1' }) }),
      makeParams(),
    );
    expect(res.status).toBe(404);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PUT(
      buildRequest({ method: 'PUT', body: JSON.stringify({ winner_id: 'p1' }) }),
      makeParams(),
    );
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: 選手変更時の級の補完は，x-org-id のかるた会の選手に絞って参照する．
 * 別の会の選手 ID を指定しても，その選手の級は対戦に書き込まれない．
 */
describe('PUT /api/matches/[id] の級の補完と対象かるた会', () => {
  test('選手変更時，級は x-org-id のかるた会の選手から補完し，返らない選手の級は書き込まない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [{ data: [{ id: 'p1', rank: 'B' }] }],
        matches: [{ data: { id: 'm1' } }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(
      buildRequest({
        method: 'PUT',
        body: JSON.stringify({ player1_id: 'p1', player2_id: 'other-org-player' }),
      }),
      makeParams(),
    );

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['org_id', USER.orgId]);
    const payload = client.calls.matches.update[0][0] as Record<string, unknown>;
    expect(payload.player1_rank).toBe('B');
    expect(payload).not.toHaveProperty('player2_rank');
  });
});

describe('DELETE /api/matches/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(403);
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: null }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(500);
  });
});
