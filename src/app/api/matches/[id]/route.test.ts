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

import { PUT, DELETE } from './route';

const USER = createAuthUser();

// ID は UUID の形（route はパスの ID が UUID の形でないとき 404 を返す）
const MATCH_ID = '00000000-0000-4000-8000-0000000000c1';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';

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

describe('PUT /api/matches/[id] の認証・権限', () => {
  test('未認証なら 401 で書き込まない', async () => {
    const client = createMockSupabaseClient();
    mockApiClient.current = client;
    const res = await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());
    expect(res.status).toBe(401);
    expect(client.calls.matches).toBeUndefined();
  });

  test('viewer は 403 で書き込まない', async () => {
    const client = createAuthedMockClient({ ...USER, role: 'viewer' });
    mockApiClient.current = client;
    const res = await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());
    expect(res.status).toBe(403);
    expect(client.calls.matches).toBeUndefined();
  });
});

/**
 * 仕様（Issue #207 団体戦）: { swap_sides: true } で，その対戦（自分の会の行に限る）の player1_id と player2_id，
 * player1_rank と player2_rank を入れ替える．勝者・枚数差・備考・team_match_id は変えない．
 * 読んだ時点の左右のままの場合だけ更新する．無い・別の会は 404，読んだ後に削除・変更されたら 409，
 * swap_sides が true 以外は 400，他の項目と一緒なら 400．
 */
describe('PUT /api/matches/[id] の左右の入れ替え（swap_sides）', () => {
  const CURRENT = { player1_id: P1, player2_id: P2, player1_rank: 'A', player2_rank: 'D' };

  function swapClient(updateResult: { data: unknown; error?: unknown }, current: unknown = CURRENT) {
    return createAuthedMockClient(USER, {
      tables: { matches: [{ data: current, error: null }, updateResult as never] },
    });
  }

  test('選手と対戦時の級を入れ替えて更新し，更新後の行を返す', async () => {
    const swapped = { id: MATCH_ID, player1_id: P2, player2_id: P1, player1_rank: 'D', player2_rank: 'A' };
    const client = swapClient({ data: swapped, error: null });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(swapped);
    expect(client.calls.matches.update).toHaveLength(1);
    const payload = client.calls.matches.update[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ player1_id: P2, player2_id: P1, player1_rank: 'D', player2_rank: 'A' });
  });

  test('勝者・枚数差・備考・団体戦の所属は更新内容に含めない（変えない）', async () => {
    const client = swapClient({ data: { id: MATCH_ID }, error: null });
    mockApiClient.current = client;

    await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());

    const payload = client.calls.matches.update[0][0] as Record<string, unknown>;
    for (const key of ['winner_id', 'card_diff', 'note', 'team_match_id']) {
      expect(payload).not.toHaveProperty(key);
    }
  });

  test('選手の問い合わせはせず，読み込みと更新は自分の会の行に絞る', async () => {
    const client = swapClient({ data: { id: MATCH_ID }, error: null });
    mockApiClient.current = client;

    await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());

    expect(client.calls.players).toBeUndefined();
    const orgFilters = client.calls.matches.eq.filter(([col]) => col === 'org_id');
    // 読み込みと更新の 2 回とも会で絞る
    expect(orgFilters).toHaveLength(2);
    expect(orgFilters.every(([, v]) => v === USER.orgId)).toBe(true);
    expect(client.calls.matches.eq.filter(([col, v]) => col === 'id' && v === MATCH_ID)).toHaveLength(2);
  });

  test('更新は読んだ時点の左右のままの場合に限る（同時操作で二重に入れ替わらない）', async () => {
    const client = swapClient({ data: { id: MATCH_ID }, error: null });
    mockApiClient.current = client;

    await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());

    expect(client.calls.matches.eq).toContainEqual(['player1_id', P1]);
    expect(client.calls.matches.eq).toContainEqual(['player2_id', P2]);
  });

  test('対戦が無い・別の会（読み込みで 0 件）なら 404 で更新しない', async () => {
    const client = swapClient({ data: { id: MATCH_ID }, error: null }, null);
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());

    expect(res.status).toBe(404);
    expect(client.calls.matches.update).toBeUndefined();
  });

  test('読んだ後に削除・変更された（更新が 0 件）なら 409', async () => {
    const client = swapClient({ data: null, error: null });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());

    expect(res.status).toBe(409);
    expect((await res.json()).error).toEqual(expect.any(String));
  });

  test('読み込みでエラーなら 500 で更新しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());

    expect(res.status).toBe(500);
    expect(client.calls.matches.update).toBeUndefined();
  });

  test('更新でエラーなら 500', async () => {
    mockApiClient.current = swapClient({ data: null, error: { message: 'fail' } });
    const res = await PUT(buildRequest(putBody({ swap_sides: true })), makeParams());
    expect(res.status).toBe(500);
  });

  // 受け付けるのは { swap_sides: true } だけ．結果・選手を直接書き換える旧来のボディ（Issue #393 で廃止）も弾く
  test.each<[string, Record<string, unknown>]>([
    ['空のオブジェクト', {}],
    ['swap_sides が false', { swap_sides: false }],
    ['swap_sides が文字列', { swap_sides: 'true' }],
    ['swap_sides が数値', { swap_sides: 1 }],
    ['swap_sides が null', { swap_sides: null }],
    ['旧来の結果の更新', { winner_id: P1, card_diff: 5 }],
    ['旧来の結果の取り消し', { winner_id: null, card_diff: null }],
    ['旧来の備考の更新', { note: 'メモ' }],
    ['旧来の選手の更新', { player1_id: P2, player2_id: P1 }],
    ['swap_sides と winner_id', { swap_sides: true, winner_id: P1 }],
    ['swap_sides と winner_id（null）', { swap_sides: true, winner_id: null }],
    ['swap_sides と card_diff', { swap_sides: true, card_diff: 3 }],
    ['swap_sides と note', { swap_sides: true, note: 'メモ' }],
    ['swap_sides と player1_id', { swap_sides: true, player1_id: P2 }],
    ['swap_sides と player2_id', { swap_sides: true, player2_id: P1 }],
    ['swap_sides と未知の項目', { swap_sides: true, unknown: 1 }],
  ])('%s は 400 で DB に触れない', async (_label, body) => {
    const client = swapClient({ data: { id: MATCH_ID }, error: null });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody(body)), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual(expect.any(String));
    // 認証（memberships の読み取り）以外のテーブルに触れない
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('パスの ID が UUID の形でないなら 404 で DB に問い合わせない', async () => {
    const client = swapClient({ data: { id: MATCH_ID }, error: null });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ swap_sides: true })), makeParams('not-a-uuid'));

    expect(res.status).toBe(404);
    expect(client.calls.matches).toBeUndefined();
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

  describe('団体戦のペアの削除', () => {
    const TEAM_ID = '00000000-0000-4000-8000-0000000000d1';

    test('団体戦の最後のペアを消すと，空になった団体戦も消す', async () => {
      const client = createAuthedMockClient(USER, {
        tables: {
          matches: [{ data: [{ id: MATCH_ID, team_match_id: TEAM_ID }] }, { data: null, count: 0 } as never],
          team_matches: [{ data: null }],
        },
      });
      mockApiClient.current = client;
      const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
      expect(res.status).toBe(200);
      expect(client.calls.team_matches?.delete).toHaveLength(1);
      expect(client.calls.team_matches.eq).toContainEqual(['id', TEAM_ID]);
      expect(client.calls.team_matches.eq).toContainEqual(['org_id', USER.orgId]);
    });

    test('個人戦のペアを消しても団体戦には触れない', async () => {
      const client = createAuthedMockClient(USER, {
        tables: { matches: [{ data: [{ id: MATCH_ID, team_match_id: null }] }] },
      });
      mockApiClient.current = client;
      const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
      expect(res.status).toBe(200);
      expect(client.calls.team_matches).toBeUndefined();
    });
  });

});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）と，UUID の形でない ID の 404 はボディの検証より先に返す
 */
describe('PUT /api/matches/[id] のボディの形式', () => {
  function send(raw: string, id?: string) {
    return PUT(makeRequest(`http://localhost/api/matches/${MATCH_ID}`, { method: 'PUT', body: raw }), makeParams(id));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['文字列', '"swap_sides"'],
    ['数値', '1'],
    ['配列', JSON.stringify([{ swap_sides: true }])],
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
