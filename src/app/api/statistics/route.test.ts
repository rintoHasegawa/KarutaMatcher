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

import { GET } from './route';

const USER = createAuthUser();

function buildRequest(url: string): NextRequest {
  return makeRequest(url);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/statistics', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest('http://localhost/api/statistics'));
    expect(res.status).toBe(401);
  });

  test('matches 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET(buildRequest('http://localhost/api/statistics'));
    expect(res.status).toBe(500);
  });

  test('players 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [] }],
        players: [{ data: null, error: { message: 'fail' } }],
      },
    });
    const res = await GET(buildRequest('http://localhost/api/statistics'));
    expect(res.status).toBe(500);
  });

  // 欠けた参加日数を正しい数として見せないため，休みだけの失敗でも全体をエラーにする
  test('match_rests 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [] }],
        players: [{ data: [] }],
        match_rests: [{ data: null, error: { message: 'fail' } }],
      },
    });
    const res = await GET(buildRequest('http://localhost/api/statistics'));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: expect.any(String) });
  });

  test('休みも会と期間で絞り込んで集計し，休みだけの選手も参加日数・休みを付けて返す', async () => {
    const player = (id: string) => ({
      id, name: id, name_kana: id, rank: 'A', is_active: true, deleted_at: null, grade_options: null,
    });
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [
          {
            data: [
              { id: 'm1', date: '2026-04-01', match_no: 1, player1_id: 'p1', player2_id: 'p2', player1_rank: 'A', player2_rank: 'A', winner_id: 'p1', card_diff: 3 },
            ],
          },
        ],
        match_rests: [
          {
            data: [
              { id: 'r1', player_id: 'p1', date: '2026-04-01', match_no: 2 },
              { id: 'r2', player_id: 'p3', date: '2026-04-01', match_no: 1 },
              { id: 'r3', player_id: 'p3', date: '2026-04-02', match_no: 1 },
            ],
          },
        ],
        players: [{ data: [player('p1'), player('p2'), player('p3')] }],
      },
    });
    mockApiClient.current = client;

    const res = await GET(buildRequest('http://localhost/api/statistics?date_from=2026-04-01&date_to=2026-04-30'));

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>[];
    expect(body.map((s) => [s.playerId, s.matchesPlayed, s.attendanceDays, s.rests])).toEqual([
      ['p1', 1, 1, 1],
      ['p2', 1, 1, 0],
      ['p3', 0, 2, 2],
    ]);
    expect(client.calls.match_rests.eq).toContainEqual(['org_id', USER.orgId]);
    expect(client.calls.match_rests.gte).toEqual([['date', '2026-04-01']]);
    expect(client.calls.match_rests.lte).toEqual([['date', '2026-04-30']]);
  });

  test('正常時は統計データ（配列）を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [] }],
        players: [{ data: [] }],
      },
    });
    const res = await GET(buildRequest('http://localhost/api/statistics?active=active'));
    expect(res.status).toBe(200);
    expect(Array.isArray(await res.json())).toBe(true);
  });

  // Issue #165: 対戦数が同じ相手の並び等が読み込むたびに変わらないよう，対戦データの取得順を固定する
  test('対戦数が同じ相手は，取得した順によらず新しい対戦（日付降順 → 試合番号降順 → id 昇順）の相手から並ぶ', async () => {
    const match = (id: string, date: string, matchNo: number, opponent: string) => ({
      id, date, match_no: matchNo, player1_id: 'p1', player2_id: opponent, player1_rank: 'A', player2_rank: 'A', winner_id: 'p1', card_diff: 1,
    });
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [
          {
            data: [
              match('m1', '2026-04-01', 9, 'old'),
              match('m2', '2026-04-02', 2, 'mid'),
              match('m4', '2026-04-02', 10, 'newB'),
              match('m3', '2026-04-02', 10, 'newA'),
            ],
          },
        ],
        players: [
          {
            data: ['p1', 'old', 'mid', 'newA', 'newB'].map((id) => ({
              id, name: id, name_kana: id, rank: 'A', deleted_at: null, grade_options: null,
            })),
          },
        ],
      },
    });

    const res = await GET(buildRequest('http://localhost/api/statistics'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body[0].headToHead.map((h: { opponentId: string }) => h.opponentId)).toEqual(['newA', 'newB', 'mid', 'old']);
  });

  // 仕様（SPEC_01「統計画面」）: 削除済みの選手も含めて集計し，isDeleted / opponentDeleted を返す
  test('選手を deleted_at で絞り込まず，削除済みの選手に isDeleted・opponentDeleted を付けて返す', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [
          {
            data: [
              { id: 'm1', date: '2026-04-01', match_no: 1, player1_id: 'p1', player2_id: 'pd', player1_rank: 'A', player2_rank: 'C', winner_id: 'p1', card_diff: 3 },
            ],
          },
        ],
        players: [
          {
            data: [
              { id: 'p1', name: '山田', name_kana: 'ヤマダ', rank: 'A', deleted_at: null, grade_options: null },
              { id: 'pd', name: '削除', name_kana: 'サクジョ', rank: 'C', deleted_at: '2026-01-01T00:00:00Z', grade_options: null },
            ],
          },
        ],
      },
    });
    mockApiClient.current = client;

    const res = await GET(buildRequest('http://localhost/api/statistics'));
    const body = await res.json();

    expect(res.status).toBe(200);
    const deletedAtFilters = [...(client.calls.players.is ?? []), ...(client.calls.players.eq ?? [])].filter(
      (args) => args[0] === 'deleted_at',
    );
    expect(deletedAtFilters).toEqual([]);
    const byId = new Map(body.map((s: { playerId: string }) => [s.playerId, s]));
    expect(byId.get('pd')).toMatchObject({ isDeleted: true });
    expect(byId.get('p1')).toMatchObject({ isDeleted: false });
    expect((byId.get('p1') as { headToHead: unknown[] }).headToHead).toContainEqual(
      expect.objectContaining({ opponentId: 'pd', opponentDeleted: true }),
    );
  });
});

/** 期待: 日付の絞り込みが実在する YYYY-MM-DD でなければ 400 で DB に問い合わせない．空文字は絞り込みなし */
describe('GET /api/statistics の日付の絞り込みの検証', () => {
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
    const client = createAuthedMockClient(USER, { tables: { matches: [{ data: [] }], players: [{ data: [] }] } });
    mockApiClient.current = client;

    const res = await GET(makeRequest(`http://localhost/api/statistics?${query}`));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付の形式が不正です');
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('空文字は絞り込みなしとして扱う', async () => {
    const client = createAuthedMockClient(USER, { tables: { matches: [{ data: [] }], players: [{ data: [] }] } });
    mockApiClient.current = client;

    const res = await GET(makeRequest('http://localhost/api/statistics?date_from=&date_to='));

    expect(res.status).toBe(200);
    expect(client.calls.matches.gte ?? []).toEqual([]);
    expect(client.calls.matches.lte ?? []).toEqual([]);
  });
});
