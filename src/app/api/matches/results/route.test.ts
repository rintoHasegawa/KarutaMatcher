// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { MAX_CARD_DIFF } from '@/constants/match';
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
 * 仕様（Issue #258）: 対戦の結果のうち，変えた欄だけをまとめて保存する．
 * ほかの人が先に別の値で保存していた欄が 1 つでもあれば，何も書かずに 409 で欄と保存済みの値を返す
 */

const USER = createAuthUser();
const M1 = '00000000-0000-4000-8000-0000000000c1';
const M2 = '00000000-0000-4000-8000-0000000000c2';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const P3 = '00000000-0000-4000-8000-0000000000a3';

function change(overrides: Record<string, unknown> = {}) {
  return {
    id: M1,
    player1Id: P1,
    player2Id: P2,
    set: { note: 'メモ' },
    expected: { note: '' },
    ...overrides,
  };
}

const call = (body: unknown) =>
  PUT(
    makeRequest('http://localhost/api/matches/results', {
      method: 'PUT',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

function setup(
  result: { data?: unknown; error?: unknown } = { data: { ok: true } },
  role = 'editor',
) {
  const rpc = vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
  mockApiClient.current = Object.assign(createAuthedMockClient({ ...USER, role }), { rpc });
  return rpc;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/matches/results: 権限', () => {
  test('未ログインは 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await call({ changes: [change()] })).status).toBe(401);
  });

  test('viewer は 403 で，何も書かない', async () => {
    const rpc = setup(undefined, 'viewer');
    expect((await call({ changes: [change()] })).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  test.each(['editor', 'admin', 'master'])('%s は保存できる', async (role) => {
    setup(undefined, role);
    expect((await call({ changes: [change()] })).status).toBe(200);
  });
});

describe('PUT /api/matches/results: 入力の検証', () => {
  test.each<[string, unknown]>([
    ['壊れた JSON', '{'],
    ['配列', []],
    ['changes が無い', {}],
    ['changes が空', { changes: [] }],
    ['changes が配列でない', { changes: change() }],
    ['変更が null', { changes: [null] }],
    ['多すぎる', { changes: Array.from({ length: 201 }, () => change()) }],
    ['ID が UUID でない', { changes: [change({ id: 'm1' })] }],
    ['選手の ID が UUID でない', { changes: [change({ player1Id: 'p1' })] }],
    ['選手の ID が無い', { changes: [change({ player2Id: undefined })] }],
    ['set が無い', { changes: [change({ set: undefined })] }],
    ['set が空', { changes: [change({ set: {} })] }],
    [
      'set が知らない欄だけ',
      { changes: [change({ set: { org_id: P1 }, expected: { org_id: P1 } })] },
    ],
    ['expected が無い', { changes: [change({ expected: undefined })] }],
    ['変える欄の expected が無い', { changes: [change({ expected: {} })] }],
    [
      '勝者が対戦の選手でない',
      { changes: [change({ set: { winnerId: P3 }, expected: { winnerId: null } })] },
    ],
    ['枚数差が負', { changes: [change({ set: { cardDiff: -1 }, expected: { cardDiff: null } })] }],
    [
      '枚数差が上限超え',
      { changes: [change({ set: { cardDiff: MAX_CARD_DIFF + 1 }, expected: { cardDiff: null } })] },
    ],
    [
      '枚数差が文字列',
      { changes: [change({ set: { cardDiff: '3' }, expected: { cardDiff: null } })] },
    ],
    [
      '枚数差が小数',
      { changes: [change({ set: { cardDiff: 1.5 }, expected: { cardDiff: null } })] },
    ],
    ['備考が null', { changes: [change({ set: { note: null } })] }],
    [
      'expected の枚数差が文字列',
      { changes: [change({ set: { cardDiff: 3 }, expected: { cardDiff: '1' } })] },
    ],
    [
      '同じ対戦が 2 回',
      { changes: [change(), change({ set: { cardDiff: 3 }, expected: { cardDiff: null } })] },
    ],
    [
      '1 件だけ不正',
      {
        changes: [
          change(),
          change({ id: M2, set: { cardDiff: 99 }, expected: { cardDiff: null } }),
        ],
      },
    ],
  ])('%sなら 400 で，何も書かない', async (_label, body) => {
    const rpc = setup();
    const res = await call(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual(expect.any(String));
    expect(rpc).not.toHaveBeenCalled();
  });

  test('大文字と小文字が違うだけの同じ対戦も 2 回とみなす', async () => {
    const id = 'abcdef00-0000-4000-8000-0000000000c1';
    const rpc = setup();
    expect(
      (await call({ changes: [change({ id }), change({ id: id.toUpperCase() })] })).status,
    ).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('PUT /api/matches/results: 保存', () => {
  test('変えた欄だけを，変える前の値と対戦の選手を添えて，この会の対戦として 1 回で渡す', async () => {
    const rpc = setup();
    const res = await call({
      changes: [
        change({
          set: { winnerId: P2, cardDiff: 0 },
          expected: { winnerId: P1, cardDiff: null, note: '使わない' },
        }),
        change({
          id: M2,
          set: { winnerId: null, note: '', org_id: 'x' },
          expected: { winnerId: P1, note: '前' },
        }),
      ],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(rpc.mock.calls).toEqual([
      [
        'save_match_results',
        {
          p_org_id: USER.orgId,
          p_changes: [
            {
              id: M1,
              player1_id: P1,
              player2_id: P2,
              set: { winner_id: P2, card_diff: 0 },
              expected: { winner_id: P1, card_diff: null },
            },
            {
              id: M2,
              player1_id: P1,
              player2_id: P2,
              set: { winner_id: null, note: '' },
              expected: { winner_id: P1, note: '前' },
            },
          ],
        },
      ],
    ]);
  });

  test('ぶつかったら 409 で，欄の名前を画面の名前に直し，保存済みの値（null も）を返す', async () => {
    setup({
      data: {
        ok: false,
        conflicts: [
          { id: M1, field: 'winner_id', current: P1 },
          { id: M1, field: 'card_diff', current: null },
          { id: M1, field: 'note', current: '' },
          { id: M2, field: 'match' },
          { id: M2, field: 'players' },
        ],
      },
    });
    const res = await call({ changes: [change()] });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: EDIT_CONFLICT_MESSAGES.changedByOthers,
      conflicts: [
        { id: M1, field: 'winnerId', current: P1 },
        { id: M1, field: 'cardDiff', current: null },
        { id: M1, field: 'note', current: '' },
        { id: M2, field: 'match' },
        { id: M2, field: 'players' },
      ],
    });
  });

  test('DB 関数が権限なしで止めたら 403，その他のエラーは 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    setup({ error: { message: 'match_save_forbidden' } });
    expect((await call({ changes: [change()] })).status).toBe(403);
    setup({ error: { message: 'boom' } });
    expect((await call({ changes: [change()] })).status).toBe(500);
    spy.mockRestore();
  });
});
