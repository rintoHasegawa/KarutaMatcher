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

  test.each([
    ['false', false],
    ['文字列 "true"', 'true'],
    ['1', 1],
    ['null', null],
  ])('swap_sides が true 以外（%s）なら 400 で DB に触れない', async (_label, value) => {
    const client = swapClient({ data: { id: MATCH_ID }, error: null });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ swap_sides: value })), makeParams());

    expect(res.status).toBe(400);
    expect(client.calls.matches).toBeUndefined();
  });

  test.each([
    ['winner_id', { winner_id: P1 }],
    ['winner_id（null）', { winner_id: null }],
    ['card_diff', { card_diff: 3 }],
    ['note', { note: 'メモ' }],
    ['player1_id', { player1_id: P2 }],
    ['player2_id', { player2_id: P1 }],
  ])('他の項目（%s）と一緒なら 400 で DB に触れない', async (_label, extra) => {
    const client = swapClient({ data: { id: MATCH_ID }, error: null });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ swap_sides: true, ...extra })), makeParams());

    expect(res.status).toBe(400);
    expect(client.calls.matches).toBeUndefined();
    expect(client.calls.players).toBeUndefined();
  });

  test('パスの ID が UUID の形でないなら 404 で DB に問い合わせない', async () => {
    const client = swapClient({ data: { id: MATCH_ID }, error: null });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ swap_sides: true })), makeParams('not-a-uuid'));

    expect(res.status).toBe(404);
    expect(client.calls.matches).toBeUndefined();
  });

  test('選手 ID を送る従来の経路は今の級で書き直す（入れ替えの経路を通らない）', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P1, rank: 'B' }, { id: P2, rank: 'E' })],
        matches: [{ data: { id: MATCH_ID } }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ player1_id: P2, player2_id: P1 })), makeParams());

    expect(res.status).toBe(200);
    expect(client.calls.matches.update).toHaveLength(1);
    const payload = client.calls.matches.update[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ player1_id: P2, player2_id: P1, player1_rank: 'E', player2_rank: 'B' });
    // 読んだ時点の左右による絞り込みはしない
    expect(client.calls.matches.eq.some(([col]) => col === 'player1_id' || col === 'player2_id')).toBe(false);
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
 * 入力の検証（信頼境界は API Route．.claude/rules/error-handling.md）:
 * 勝者はその対戦の選手（更新後の player1・player2）のどちらかに限る．
 * 枚数差は null か 0〜MAX_CARD_DIFF の整数に限る（UI の検証と同じ範囲）．
 */
describe('PUT /api/matches/[id] の勝者・枚数差の検証', () => {
  const P3 = '00000000-0000-4000-8000-0000000000a3';

  test.each([
    ['負数', -1],
    ['上限超え', 51],
    ['巨大値', 1_000_000_000],
    ['小数', 1.5],
    ['文字列', '5'],
  ])('card_diff が%sなら 400 で更新しない', async (_label, cardDiff) => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: { id: MATCH_ID } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ card_diff: cardDiff })), makeParams());

    expect(res.status).toBe(400);
    expect(client.calls.matches?.update).toBeUndefined();
  });

  test.each([
    ['0', 0],
    ['上限', 50],
    ['null（未記録）', null],
  ])('card_diff が%sなら更新する', async (_label, cardDiff) => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: { id: MATCH_ID } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ card_diff: cardDiff })), makeParams());

    expect(res.status).toBe(200);
    const payload = client.calls.matches.update[0][0] as Record<string, unknown>;
    expect(payload.card_diff).toBe(cardDiff);
  });

  test('選手と同時に指定した勝者がどちらの選手でもなければ 400 で更新しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P1 }, { id: P2 }, { id: P3 })],
        matches: [{ data: { id: MATCH_ID } }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(
      buildRequest(putBody({ player1_id: P1, player2_id: P2, winner_id: P3 })),
      makeParams(),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('選手の指定が不正です');
    expect(client.calls.matches?.update).toBeUndefined();
  });

  test('勝者だけの更新は，勝者がその対戦の選手である場合に限って更新する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P1 })], matches: [{ data: { id: MATCH_ID } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ winner_id: P1 })), makeParams());

    expect(res.status).toBe(200);
    expect(client.calls.matches.or).toContainEqual([`player1_id.eq.${P1},player2_id.eq.${P1}`]);
  });

  test('勝者がその対戦の選手でない（更新 0 件・対戦は存在する）なら 400', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P3 })],
        // 1 回目: 条件付き更新が 0 件．2 回目: 対戦の存在確認
        matches: [{ data: null }, { data: { id: MATCH_ID } }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ winner_id: P3 })), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('選手の指定が不正です');
  });

  test('片方の選手だけ変えるとき，勝者が新しい選手でなければ残る側の選手であることを更新の条件にする', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P1 }, { id: P3 })],
        matches: [{ data: { id: MATCH_ID } }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest(putBody({ player1_id: P3, winner_id: P1 })), makeParams());

    expect(res.status).toBe(200);
    expect(client.calls.matches.eq).toContainEqual(['player2_id', P1]);
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）と，UUID の形でない ID の 404はボディの検証より先に返す
 */
describe('PUT /api/matches/[id] のボディの形式', () => {
  function send(raw: string, id?: string) {
    return PUT(makeRequest(`http://localhost/api/matches/${MATCH_ID}`, { method: 'PUT', body: raw }), makeParams(id));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ winner_id: P1 }])],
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
