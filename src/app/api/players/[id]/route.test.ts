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

import { GET, PATCH, DELETE } from './route';

const USER = createAuthUser();

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/players/p1', init);
}

function makeParams(id = 'p1') {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/players/[id]', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest(), makeParams());
    expect(res.status).toBe(401);
  });

  test('選手が見つかれば 200', async () => {
    const player = { id: 'p1', name: '山田' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: player }] },
    });
    const res = await GET(buildRequest(), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(player);
  });

  test('選手が見つからなければ 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'not found' } }] },
    });
    const res = await GET(buildRequest(), makeParams());
    expect(res.status).toBe(404);
  });
});

describe('PATCH /api/players/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(),
    );
    expect(res.status).toBe(403);
  });

  test('名前が空文字なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '   ' }) }),
      makeParams(),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('名前は必須です');
  });

  test('正常時は更新結果を返す', async () => {
    const updated = { id: 'p1', name: '新名前' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: updated }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(updated);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(),
    );
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/players/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(403);
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: [{ id: 'p1' }], error: null }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_01「選手管理 > アクティブ設定」）:
 * PATCH も isActive（boolean）を players.is_active に保存する．boolean 以外は 400．
 */
describe('PATCH /api/players/[id] のアクティブ設定', () => {
  async function patchWith(body: Record<string, unknown>) {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: { id: 'p1' } }] },
    });
    mockApiClient.current = client;
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify(body) }),
      makeParams(),
    );
    return { res, client };
  }

  test('isActive: false を送ると is_active=false で更新される', async () => {
    const { res, client } = await patchWith({ name: '山田', isActive: false });

    expect(res.status).toBe(200);
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload.is_active).toBe(false);
  });

  test('isActive: true を送ると is_active=true で更新される', async () => {
    const { res, client } = await patchWith({ isActive: true });

    expect(res.status).toBe(200);
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload.is_active).toBe(true);
  });

  test('isActive を送らなければ is_active は更新対象に含まれない', async () => {
    const { res, client } = await patchWith({ name: '山田' });

    expect(res.status).toBe(200);
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('is_active');
  });

  test.each([
    ['文字列 "false"', 'false'],
    ['null', null],
    ['数値 0', 0],
  ])('isActive が boolean 以外（%s）なら 400 を返し，更新しない', async (_label, value) => {
    const { res, client } = await patchWith({ name: '山田', isActive: value });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('アクティブの指定が不正です');
    expect(client.calls.players?.update ?? []).toHaveLength(0);
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）:
 * ID 指定の取得・更新・削除も対象かるた会（x-org-id）の org_id で絞り込む（RLS だけに頼らない）．
 * 別の会の行は存在を明かさないよう「見つからない」として 404 を返し，更新・削除で対象が 0 件のときも 404．
 */
describe('/api/players/[id] の対象かるた会による絞り込み', () => {
  const ORG_USER = createAuthUser({ orgId: 'org-A' });

  test('GET は id と x-org-id のかるた会で絞り込み，削除済みを除く', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data: { id: 'p1', org_id: 'org-A' } }] },
    });
    mockApiClient.current = client;

    const res = await GET(buildRequest(), makeParams('p1'));

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['id', 'p1']);
    expect(client.calls.players.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.players.is).toContainEqual(['deleted_at', null]);
  });

  test('GET で別の会の選手（絞り込みで 0 件）は 404「選手が見つかりません」', async () => {
    mockApiClient.current = createAuthedMockClient(ORG_USER, {
      tables: {
        players: [{ data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } }],
      },
    });

    const res = await GET(buildRequest(), makeParams('other-org-player'));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('選手が見つかりません');
  });

  test('PATCH は id と x-org-id のかるた会で絞り込んで更新する', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data: { id: 'p1', name: '新名前' } }] },
    });
    mockApiClient.current = client;

    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams('p1'),
    );

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['id', 'p1']);
    expect(client.calls.players.eq).toContainEqual(['org_id', 'org-A']);
  });

  test('PATCH で更新対象が 0 件（別の会の選手・存在しない・削除済み）なら 404', async () => {
    mockApiClient.current = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data: null, error: null }] },
    });

    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams('other-org-player'),
    );

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('選手が見つかりません');
  });

  test('DELETE は id と x-org-id のかるた会で絞り込んで論理削除する', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data: [{ id: 'p1' }] }] },
    });
    mockApiClient.current = client;

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams('p1'));

    expect(res.status).toBe(200);
    expect(client.calls.players.eq).toContainEqual(['id', 'p1']);
    expect(client.calls.players.eq).toContainEqual(['org_id', 'org-A']);
    // 論理削除（物理削除はしない）
    expect(client.calls.players.delete).toBeUndefined();
    const payload = client.calls.players.update[0][0] as Record<string, unknown>;
    expect(typeof payload.deleted_at).toBe('string');
  });

  test.each([
    ['空配列', []],
    ['null', null],
  ])('DELETE で削除対象が 0 件（%s）なら 404', async (_label, data) => {
    mockApiClient.current = createAuthedMockClient(ORG_USER, {
      tables: { players: [{ data, error: null }] },
    });

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams('other-org-player'));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('選手が見つかりません');
  });
});
