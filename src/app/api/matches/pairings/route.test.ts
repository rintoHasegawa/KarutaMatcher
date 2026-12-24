// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { makeRequest } from '@/test-utils/request';
import {
  createAuthedMockClient,
  createAuthUser,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { PUT } from './route';

/**
 * 仕様（Issue #258）: 1 試合の組み合わせ・休みを全体で 1 つの欄とみなして保存する．
 * 編集を始めたときの全体と今が少しでも違えば，何も書かずに 409 で今の内容を返す
 */

const USER = createAuthUser();
const DATE = '2026-04-01';
const id = (suffix: string) => `00000000-0000-4000-8000-0000000000${suffix}`;
const [M1, M2, M3] = ['c1', 'c2', 'c3'].map(id);
const [P1, P2, P3, P4, P5, P6, P7, GONE, OTHER_ORG] = [
  'a1',
  'a2',
  'a3',
  'a4',
  'a5',
  'a6',
  'a7',
  'ad',
  'ff',
].map(id);

/** この会の選手（GONE は削除済み，OTHER_ORG は含まれない） */
const PLAYER_ROWS = [
  ...[P1, P2, P3, P4, P5, P6, P7].map((playerId, i) => ({
    id: playerId,
    rank: 'ABCDEFA'[i],
    deleted_at: null,
  })),
  { id: GONE, rank: 'B', deleted_at: '2026-03-01T00:00:00Z' },
];

function body(overrides: Record<string, unknown> = {}) {
  return {
    date: DATE,
    matchNo: 2,
    expected: { pairs: { [M1]: [P1, P2], [M2]: [P3, P4] }, restPlayerId: null },
    deletes: [],
    updates: [],
    inserts: [],
    restPlayerId: null,
    ...overrides,
  };
}

const call = (value: unknown) =>
  PUT(
    makeRequest('http://localhost/api/matches/pairings', {
      method: 'PUT',
      body: typeof value === 'string' ? value : JSON.stringify(value),
    }),
  );

function setup(
  result: { data?: unknown; error?: unknown } = { data: { ok: true, remaining: 1 } },
  {
    role = 'editor',
    players = { data: PLAYER_ROWS } as { data?: unknown; error?: { message: string } },
  } = {},
) {
  const rpc = vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
  const client = Object.assign(
    createAuthedMockClient({ ...USER, role }, { tables: { players: [players] } }),
    { rpc },
  );
  mockApiClient.current = client;
  return { rpc, client };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/matches/pairings: 権限', () => {
  test('未ログインは 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await call(body())).status).toBe(401);
  });

  test('viewer は 403 で，何も書かない', async () => {
    const { rpc } = setup(undefined, { role: 'viewer' });
    expect((await call(body())).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('PUT /api/matches/pairings: 入力の検証', () => {
  const pair = (player1Id: unknown, player2Id: unknown, matchId?: unknown) => ({
    id: matchId,
    player1Id,
    player2Id,
  });

  test.each<[string, unknown]>([
    ['壊れた JSON', '{'],
    ['日付が無い', body({ date: undefined })],
    ['実在しない日付', body({ date: '2026-02-31' })],
    ['試合番号が 0', body({ matchNo: 0 })],
    ['試合番号が文字列', body({ matchNo: '2' })],
    ['expected が無い', body({ expected: undefined })],
    ['expected の pairs が無い', body({ expected: { restPlayerId: null } })],
    [
      'expected の対戦の ID が UUID でない',
      body({ expected: { pairs: { m1: [P1, P2] }, restPlayerId: null } }),
    ],
    ['expected のペアが 1 人', body({ expected: { pairs: { [M1]: [P1] }, restPlayerId: null } })],
    ['expected の休みが未指定', body({ expected: { pairs: {} } })],
    ['deletes が配列でない', body({ deletes: M1 })],
    ['deletes に UUID でない値', body({ deletes: ['m1'] })],
    ['updates が無い', body({ updates: undefined })],
    ['updates の対戦の ID が無い', body({ updates: [pair(P1, P3)] })],
    ['updates の選手が UUID でない', body({ updates: [pair('p1', P3, M1)] })],
    ['inserts の選手が足りない', body({ inserts: [{ player1Id: P5 }] })],
    ['inserts に null', body({ inserts: [null] })],
    ['inserts が多すぎる', body({ inserts: Array.from({ length: 201 }, () => pair(P5, P6)) })],
    ['休みが未指定', body({ restPlayerId: undefined })],
    ['休みが UUID でない', body({ restPlayerId: 'p5' })],
    ['同じ対戦を 2 回変える', body({ updates: [pair(P1, P3, M1), pair(P1, P4, M1)] })],
    [
      '大文字・小文字だけが違う ID で同じ対戦を 2 回変える',
      body({ updates: [pair(P1, P3, M1), pair(P1, P4, M1.toUpperCase())] }),
    ],
    ['同じ対戦を消して変える', body({ deletes: [M1], updates: [pair(P1, P3, M1)] })],
    ['別の会の選手をペアに入れる', body({ updates: [pair(P1, OTHER_ORG, M1)] })],
    ['別の会の選手のペアを足す', body({ inserts: [pair(P5, OTHER_ORG)] })],
    ['別の会の選手を休みにする', body({ restPlayerId: OTHER_ORG })],
    ['削除済みの選手のペアを足す', body({ inserts: [pair(P5, GONE)] })],
    ['削除済みの選手を新しく休みにする', body({ restPlayerId: GONE })],
  ])('%sなら 400 で，何も書かない', async (_label, value) => {
    const { rpc } = setup();
    const res = await call(value);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual(expect.any(String));
    expect(rpc).not.toHaveBeenCalled();
  });

  test('既にいる削除済みの選手は，ペアの変更・元からの休みならそのまま保存できる', async () => {
    const { rpc } = setup();
    const res = await call(
      body({
        expected: { pairs: { [M1]: [P1, GONE] }, restPlayerId: GONE },
        updates: [pair(GONE, P1, M1)],
        restPlayerId: GONE,
      }),
    );
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  test('選手は，この会の選手だけから探す', async () => {
    const { client } = setup();
    await call(body({ inserts: [pair(P5, P6)] }));
    expect(client.calls.players.eq).toContainEqual(['org_id', USER.orgId]);
  });
});

/** 保存すると同じ選手が新たに 2 か所以上に入る変更を拒否する（基準は画面の保存前の検証 addsDuplicatePlayers と同じ） */
describe('PUT /api/matches/pairings: 同じ選手の重なり', () => {
  const NO_CHANGES = { deletes: [], updates: [], inserts: [], rest: null };

  test.each<[string, Record<string, unknown>]>([
    ['自分自身とのペアを足す', { inserts: [{ player1Id: P5, player2Id: P5 }] }],
    ['自分自身とのペアに変える', { updates: [{ id: M1, player1Id: P1, player2Id: P1 }] }],
    [
      '元から重なっている選手を，自分自身とのペアにする',
      {
        expected: { pairs: { [M1]: [P1, P2], [M2]: [P1, P3] }, restPlayerId: null },
        updates: [{ id: M1, player1Id: P1, player2Id: P1 }],
      },
    ],
  ])('%sなら 400 で，DB 関数を呼ばない', async (_label, input) => {
    const { rpc } = setup();
    const res = await call(body(input));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(EDIT_CONFLICT_MESSAGES.duplicatePlayers);
    expect(rpc).not.toHaveBeenCalled();
  });

  const DUPLICATING: [string, Record<string, unknown>][] = [
    [
      '足すペアどうしで重なる',
      {
        inserts: [
          { player1Id: P5, player2Id: P6 },
          { player1Id: P7, player2Id: P5 },
        ],
      },
    ],
    ['足すペアが，変えていないペアと重なる', { inserts: [{ player1Id: P1, player2Id: P5 }] }],
    [
      '変えたペアが，変えていないペアと重なる',
      { updates: [{ id: M1, player1Id: P1, player2Id: P3 }] },
    ],
    ['休みの選手がペアにもいる', { restPlayerId: P1 }],
    [
      '変えていない休みの選手を，ペアに足す',
      {
        expected: { pairs: { [M1]: [P1, P2] }, restPlayerId: P5.toUpperCase() },
        inserts: [{ player1Id: P5, player2Id: P6 }],
        restPlayerId: P5.toUpperCase(),
      },
    ],
  ];

  test.each(DUPLICATING)('%sなら 400 で，変更を DB 関数に渡さない', async (_label, input) => {
    const { rpc } = setup();
    const value = body(input);
    const res = await call(value);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(EDIT_CONFLICT_MESSAGES.duplicatePlayers);
    for (const [, args] of rpc.mock.calls) {
      expect(args.p_changes).toEqual({
        ...NO_CHANGES,
        rest: (value.expected as { restPlayerId: string | null }).restPlayerId,
      });
    }
  });

  test('空の試合に重なるペアを足すなら 400 で，DB 関数を呼ばない', async () => {
    const { rpc } = setup();
    const res = await call(
      body({
        expected: { pairs: {}, restPlayerId: P5 },
        inserts: [{ player1Id: P5, player2Id: P6 }],
        restPlayerId: P5,
      }),
    );
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  test('編集を始めたときの内容では重なっても，ほかの人が先に変えていたら 409 で今の内容を返す', async () => {
    // M2 の P3 はほかの人が P7 に替えていて，それを見たうえで P3 を M1 に入れた
    const current = { [M1]: [P1, P2], [M2]: [P7, P4] };
    const { rpc } = setup({ data: { ok: false, pairs: current, rest: null } });
    const res = await call(body({ updates: [{ id: M1, player1Id: P1, player2Id: P3 }] }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: EDIT_CONFLICT_MESSAGES.changedByOthers,
      current: { pairs: current, restPlayerId: null },
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  test.each<[string, Record<string, unknown>]>([
    ['重なりを直す', { updates: [{ id: M2, player1Id: P5, player2Id: P3 }] }],
    ['重なったペアを消す', { deletes: [M2] }],
    ['重なりを残したまま，相手を変える', { updates: [{ id: M2, player1Id: P1, player2Id: P5 }] }],
    ['重なりと関係の無いペアを足す', { inserts: [{ player1Id: P5, player2Id: P6 }] }],
  ])('元から同じ選手が重なっている試合でも，%s編集は保存できる', async (_label, input) => {
    const { rpc } = setup();
    const res = await call(
      body({
        expected: { pairs: { [M1]: [P1, P2], [M2]: [P1, P3] }, restPlayerId: null },
        ...input,
      }),
    );
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  test('自分自身とのペアが元からあっても，直す編集は保存できる', async () => {
    setup();
    const res = await call(
      body({
        expected: { pairs: { [M1]: [P1, P1] }, restPlayerId: null },
        updates: [{ id: M1, player1Id: P1, player2Id: P2 }],
      }),
    );
    expect(res.status).toBe(200);
  });

  test('消すペアの選手は，別のペア・休みに入れられる', async () => {
    setup();
    const res = await call(
      body({
        deletes: [M1.toUpperCase()],
        inserts: [{ player1Id: P1, player2Id: P5 }],
        restPlayerId: P2,
      }),
    );
    expect(res.status).toBe(200);
  });
});

describe('PUT /api/matches/pairings: 保存', () => {
  test('削除・変更・追加・休みを，編集を始めたときの全体と一緒に 1 回で渡す（級は選手の今の級）', async () => {
    const { rpc, client } = setup();
    const res = await call(
      body({
        expected: { pairs: { [M1]: [P1, P2], [M2]: [P3, P4], [M3]: [P5, P6] }, restPlayerId: null },
        deletes: [M3],
        updates: [
          { id: M1, player1Id: P3, player2Id: P2, player1_rank: 'F' },
          { id: M2, player1Id: P1, player2Id: P4 },
        ],
        inserts: [{ player1Id: P5, player2Id: P6 }],
        restPlayerId: P7,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(rpc.mock.calls).toEqual([
      [
        'save_match_pairings',
        {
          p_org_id: USER.orgId,
          p_date: DATE,
          p_match_no: 2,
          p_expected: { pairs: { [M1]: [P1, P2], [M2]: [P3, P4], [M3]: [P5, P6] }, rest: null },
          p_changes: {
            deletes: [M3],
            updates: [
              { id: M1, player1_id: P3, player2_id: P2, player1_rank: 'C', player2_rank: 'B' },
              { id: M2, player1_id: P1, player2_id: P4, player1_rank: 'A', player2_rank: 'D' },
            ],
            inserts: [{ player1_id: P5, player2_id: P6, player1_rank: 'E', player2_rank: 'F' }],
            rest: P7,
          },
        },
      ],
    ]);
    // テーブルに直接書き込まない（途中まで保存された状態を残さないため）
    expect(client.calls.matches).toBeUndefined();
    expect(client.calls.match_rests).toBeUndefined();
  });

  test('空になった試合への追加（expected が空）も保存できる', async () => {
    const { rpc } = setup();
    const res = await call(
      body({
        expected: { pairs: {}, restPlayerId: null },
        inserts: [{ player1Id: P1, player2Id: P2 }],
      }),
    );
    expect(res.status).toBe(200);
    expect(rpc.mock.calls[0][1].p_expected).toEqual({ pairs: {}, rest: null });
  });

  test('ほかの人が先に変えていたら 409 で，今の組み合わせと休みを返す', async () => {
    setup({ data: { ok: false, pairs: { [M1]: [P1, P3] }, rest: P5 } });
    const res = await call(body({ deletes: [M2] }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: EDIT_CONFLICT_MESSAGES.changedByOthers,
      current: { pairs: { [M1]: [P1, P3] }, restPlayerId: P5 },
    });
  });

  test('DB 関数が権限なしで止めたら 403，DB・選手の取得のエラーは 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    setup({ error: { message: 'match_save_forbidden' } });
    expect((await call(body({ deletes: [M1] }))).status).toBe(403);
    setup({ error: { message: 'boom' } });
    expect((await call(body({ deletes: [M1] }))).status).toBe(500);
    const { rpc } = setup(undefined, { players: { error: { message: 'fail' } } });
    expect((await call(body({ restPlayerId: P5 }))).status).toBe(500);
    expect(rpc).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
