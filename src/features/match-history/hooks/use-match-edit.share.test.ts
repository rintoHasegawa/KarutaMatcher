import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import {
  emitDbChange,
  emitFormShare,
  resetFormShareMock,
  sentFormShares,
  setRealtimeMembers,
} from '@/test-utils/realtime';

import { useMatchEdit } from './use-match-edit';

/**
 * 仕様（Issue #258）: 試合の編集画面の入力途中の共有と，保存時の衝突の検知．
 * 画面どうしのやり取りは，2 つの画面（フック）を並べ，一方が送った内容をもう一方に届けて確かめる
 */

vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

vi.mock('@/lib/api/client', async (importOriginal) => ({
  readApiErrorMessage: (await importOriginal<typeof import('@/lib/api/client')>())
    .readApiErrorMessage,
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

const DATE = '2026-04-01';
const SHARE_PATH = '/o/org/history/2026-04-01/1/edit';
const RESULTS_URL = '/api/matches/results';
const PAIRINGS_URL = '/api/matches/pairings';

type Row = ReturnType<typeof row>;

function row(
  id: string,
  player1_id: string,
  player2_id: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    match_no: 1,
    player1_id,
    player2_id,
    player1_rank: 'C',
    player2_rank: 'C',
    winner_id: null as string | null,
    card_diff: null as number | null,
    note: '',
    ...overrides,
  };
}

const PLAYERS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'].map((id) => ({
  id,
  name: `選手${id.slice(1)}`,
  name_kana: id,
  rank: 'C',
  deleted_at: null,
}));

function res(data: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => data } as Response;
}

/** 保存済みの内容（書き換えてから refresh すると，ほかの人の保存を再現できる） */
let server: { matches: Row[]; rest: string | null };
/** 保存の API の応答（URL → 応答．無ければ成功） */
let respond: Record<string, () => Response>;

function bodiesTo(url: string) {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([u, init]) => String(u) === url && init?.method === 'PUT')
    .map(([, init]) => JSON.parse(init!.body as string));
}

const sleep = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function open(sharePath: string | undefined = SHARE_PATH) {
  const { result } = renderHook(() => useMatchEdit({ date: DATE, matchNo: '1', sharePath }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result;
}

/** ほかの人の保存の知らせを受けて，取り直しが終わるまで待つ */
async function refresh() {
  const count = () =>
    vi.mocked(fetch).mock.calls.filter(([u]) => String(u).startsWith('/api/matches?')).length;
  const before = count();
  emitDbChange('matches');
  await waitFor(() => expect(count()).toBeGreaterThan(before), { timeout: 3000 });
  await sleep(20);
}

let relayed = 0;
/** 画面が送った内容を，ほかの画面に届ける（送った本人の画面は自分の分を無視する） */
async function relay(userId = 'u2') {
  await sleep(250);
  while (relayed < sentFormShares().length) {
    const payload = sentFormShares()[relayed++];
    const entries = (payload.entries as Record<string, unknown>[]).map((entry) => ({
      ...entry,
      u: userId,
    }));
    emitFormShare({ ...payload, u: userId, entries });
  }
}

beforeEach(() => {
  resetFormShareMock();
  relayed = 0;
  server = { matches: [row('m1', 'p1', 'p2'), row('m2', 'p3', 'p4')], rest: null };
  respond = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = String(url);
      if (path.startsWith('/api/matches?')) return res(server.matches);
      if (path.startsWith('/api/players')) return res(PLAYERS);
      if (path.startsWith('/api/match-rests?')) {
        return res(server.rest ? [{ player_id: server.rest, date: DATE, match_no: 1 }] : []);
      }
      if (path === '/api/members/names') return res({ u2: '花子' });
      return respond[path]?.() ?? res({ success: true });
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('結果の入力途中の共有（入力欄単位）', () => {
  test('相手の入力が出て，同じ対戦の別の欄に入力しても両方が残る', async () => {
    const a = await open();
    const b = await open();

    act(() => a.current.updateEdit('m1', 'winnerId', 'p1'));
    await relay();
    act(() => b.current.updateEdit('m1', 'note', '接戦'));
    await relay();

    const expected = { winnerId: 'p1', cardDiff: '', note: '接戦' };
    expect(a.current.edits.get('m1')).toEqual(expected);
    expect(b.current.edits.get('m1')).toEqual(expected);
    expect(b.current.edits.get('m2')).toEqual({ winnerId: null, cardDiff: '', note: '' });
  });

  test('同じ欄は後から入力した方になる', async () => {
    const a = await open();
    const b = await open();

    act(() => a.current.updateEdit('m1', 'cardDiff', '3'));
    await relay();
    act(() => b.current.updateEdit('m1', 'cardDiff', '5'));
    await relay();

    expect(a.current.edits.get('m1')?.cardDiff).toBe('5');
    expect(b.current.edits.get('m1')?.cardDiff).toBe('5');
  });

  test('破棄すると，相手の画面からも自分の入力が消える', async () => {
    const a = await open();
    const b = await open();
    act(() => a.current.updateEdit('m1', 'note', 'メモ'));
    await relay();
    expect(b.current.edits.get('m1')?.note).toBe('メモ');

    act(() => a.current.discardChanges());
    await relay();

    expect(a.current.edits.get('m1')?.note).toBe('');
    expect(b.current.edits.get('m1')?.note).toBe('');
    expect(b.current.hasResultChanges()).toBe(false);
  });

  test('相手だけが入力した内容は，自分の未保存の変更とは数えず，入力中の人の名前を出す', async () => {
    setRealtimeMembers([{ userId: 'u2', path: SHARE_PATH } as never]);
    const a = await open();
    const b = await open();
    await sleep(20);

    act(() => a.current.updateEdit('m1', 'note', 'メモ'));
    await relay();

    expect(a.current.hasOwnChanges()).toBe(true);
    expect(b.current.hasResultChanges()).toBe(true);
    expect(b.current.hasOwnChanges()).toBe(false);
    expect(b.current.resultTypingLabel('m1', 'note')).toBe('花子さんが入力中');
    expect(b.current.resultTypingLabel('m1', 'cardDiff')).toBeNull();
  });

  test.each([
    ['その対戦の選手でない勝者', 'winnerId', 'p1', 'p9'],
    ['数字でない枚数差', 'cardDiff', '3', 'abc'],
    ['文字列でない備考', 'note', 'メモ', { x: 1 }],
  ] as const)('%sが届いても反映しない', async (_label, field, valid, invalid) => {
    const a = await open();
    const b = await open();
    act(() => a.current.updateEdit('m1', field, valid));
    await sleep(250);
    const sent = sentFormShares().find((payload) => (payload.entries as unknown[]).length > 0)!;
    const withValue = (value: unknown) => ({
      ...sent,
      entries: (sent.entries as Record<string, unknown>[]).map((entry) => ({ ...entry, value })),
    });

    const before = b.current.edits.get('m1')![field];
    emitFormShare(withValue(invalid));
    expect(b.current.edits.get('m1')![field]).toBe(before);
    // 同じ入れ物でも，値が正しければ反映される（上が別の理由で無視されたのではない）
    emitFormShare(withValue(valid));
    expect(b.current.edits.get('m1')![field]).toBe(valid);
  });

  test('sharePath が無ければ何も送らない', async () => {
    const { result } = renderHook(() => useMatchEdit({ date: DATE, matchNo: '1' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.updateEdit('m1', 'note', 'メモ'));
    await sleep(250);
    expect(result.current.edits.get('m1')?.note).toBe('メモ');
    expect(sentFormShares()).toEqual([]);
  });
});

describe('組み合わせの入力途中の共有（全体で 1 つの欄）', () => {
  test('相手の入れ替えが出て，続けて操作した内容が相手にも出る', async () => {
    const a = await open();
    const b = await open();

    act(() => a.current.dragSwapPairingPlayers('m1', 'player1', 'm2', 'player1'));
    await relay();
    expect(b.current.pairingEdits.get('m1')).toEqual({ player1Id: 'p3', player2Id: 'p2' });
    expect(b.current.pairingEdits.get('m2')).toEqual({ player1Id: 'p1', player2Id: 'p4' });

    act(() => b.current.selectRestPlayer('p5'));
    act(() => b.current.deletePair('m2'));
    await relay();
    expect(a.current.restPlayerId).toBe('p5');
    expect([...a.current.deletedIds]).toEqual(['m2']);
    expect(a.current.pairingEdits.get('m1')).toEqual({ player1Id: 'p3', player2Id: 'p2' });
  });

  test('ほぼ同時に操作しても，どちらかの全体に揃う（部分ごとに混ざらない）', async () => {
    const a = await open();
    const b = await open();

    act(() => a.current.deletePair('m1'));
    act(() => b.current.selectRestPlayer('p5'));
    await relay();
    await relay();

    const view = (hook: typeof a) => ({
      deleted: [...hook.current.deletedIds],
      rest: hook.current.restPlayerId,
    });
    expect(view(a)).toEqual(view(b));
    expect([
      { deleted: ['m1'], rest: null },
      { deleted: [], rest: 'p5' },
    ]).toContainEqual(view(a));
  });

  test('追加したペアを相手が消すと，位置で選んでいた選手の選択を外す', async () => {
    const a = await open();
    const b = await open();
    act(() => a.current.selectAddPairPlayer('p5'));
    act(() => a.current.selectAddPairPlayer('p6'));
    await relay();
    expect(b.current.newPairs).toEqual([{ player1Id: 'p5', player2Id: 'p6' }]);
    act(() => b.current.selectPairingPlayer('new-0', 'player1'));
    expect(b.current.pairingSelection).not.toBeNull();

    act(() => a.current.removeNewPair(0));
    await relay();

    expect(b.current.newPairs).toEqual([]);
    expect(b.current.pairingSelection).toBeNull();
  });
});

describe('結果の保存', () => {
  test('変えた対戦の変えた欄だけを送る', async () => {
    const a = await open();
    act(() => a.current.updateEdit('m2', 'note', 'メモ'));
    await act(async () => expect(await a.current.saveResults()).toBe(true));

    expect(bodiesTo(RESULTS_URL)).toEqual([
      {
        changes: [
          {
            id: 'm2',
            player1Id: 'p3',
            player2Id: 'p4',
            set: { note: 'メモ' },
            expected: { note: '' },
          },
        ],
      },
    ]);
    expect(a.current.hasResultChanges()).toBe(false);
  });

  test('変えて元に戻した欄は送らない', async () => {
    const a = await open();
    act(() => a.current.updateEdit('m1', 'note', 'メモ'));
    act(() => a.current.updateEdit('m1', 'note', ''));
    expect(a.current.hasResultChanges()).toBe(false);
    await act(async () => void (await a.current.saveResults()));
    expect(bodiesTo(RESULTS_URL)).toEqual([]);
  });

  test('ほかの人の保存で取り直しても，未保存の入力は残り，触っていない欄は最新になる', async () => {
    const a = await open();
    act(() => a.current.updateEdit('m1', 'cardDiff', '7'));

    server.matches = [
      row('m1', 'p1', 'p2', { winner_id: 'p2', card_diff: 4 }),
      row('m2', 'p3', 'p4', { note: '相手の保存' }),
    ];
    await refresh();

    expect(a.current.edits.get('m1')).toEqual({ winnerId: 'p2', cardDiff: '7', note: '' });
    expect(a.current.edits.get('m2')?.note).toBe('相手の保存');

    // 「変える前の値」は入力を始めたときのまま（最新の値にすると，衝突に気付けない）
    await act(async () => void (await a.current.saveResults()));
    expect(bodiesTo(RESULTS_URL)[0].changes[0]).toMatchObject({
      set: { cardDiff: 7 },
      expected: { cardDiff: null },
    });
  });

  test('409 なら欄と保存済みの値を知らせて入力を残し，もう一度保存すると自分の値になる', async () => {
    const a = await open();
    act(() => a.current.updateEdit('m1', 'winnerId', 'p1'));
    act(() => a.current.updateEdit('m1', 'cardDiff', '7'));
    server.matches = [
      row('m1', 'p1', 'p2', { winner_id: 'p2', card_diff: 4, note: '相手の備考' }),
      server.matches[1],
    ];
    respond[RESULTS_URL] = () =>
      res(
        {
          error: 'x',
          conflicts: [
            { id: 'm1', field: 'winnerId', current: 'p2' },
            { id: 'm1', field: 'cardDiff', current: 4 },
          ],
        },
        409,
      );

    await act(async () =>
      expect(await a.current.saveResults({ keepSavingOnSuccess: true })).toBe(false),
    );

    expect(a.current.saved).toBe(false);
    expect(a.current.saving).toBe(false);
    expect(a.current.notice).toBe(EDIT_CONFLICT_MESSAGES.notSaved);
    expect(a.current.resultConflictLabel('m1', 'winnerId')).toBe('勝者 選手2');
    expect(a.current.resultConflictLabel('m1', 'cardDiff')).toBe('4');
    expect(a.current.resultConflictLabel('m1', 'note')).toBeNull();
    expect(a.current.edits.get('m1')).toEqual({
      winnerId: 'p1',
      cardDiff: '7',
      note: '相手の備考',
    });

    delete respond[RESULTS_URL];
    await act(async () => expect(await a.current.saveResults()).toBe(true));
    expect(bodiesTo(RESULTS_URL)[1]).toEqual({
      changes: [
        {
          id: 'm1',
          player1Id: 'p1',
          player2Id: 'p2',
          set: { winnerId: 'p1', cardDiff: 7 },
          expected: { winnerId: 'p2', cardDiff: 4 },
        },
      ],
    });
    expect(a.current.notice).toBeNull();
    expect(a.current.resultConflictLabel('m1', 'winnerId')).toBeNull();
  });

  test('相手が欄を空に戻していた衝突は，空だと分かる表示にする', async () => {
    server.matches = [
      row('m1', 'p1', 'p2', { winner_id: 'p1', card_diff: 3, note: '元' }),
      server.matches[1],
    ];
    const a = await open();
    act(() => a.current.updateEdit('m1', 'winnerId', 'p2'));
    act(() => a.current.updateEdit('m1', 'note', '自分'));
    server.matches = [row('m1', 'p1', 'p2'), server.matches[1]];
    respond[RESULTS_URL] = () =>
      res(
        {
          error: 'x',
          conflicts: [
            { id: 'm1', field: 'winnerId', current: null },
            { id: 'm1', field: 'note', current: '' },
          ],
        },
        409,
      );
    await act(async () => void (await a.current.saveResults()));
    expect(a.current.resultConflictLabel('m1', 'winnerId')).toBe('未記録');
    expect(a.current.resultConflictLabel('m1', 'note')).toBe('（空欄）');
  });
});

describe('対戦の選手が変わった・対戦が消えた', () => {
  test.each<[string, () => Row[]]>([
    ['選手が変わった', () => [row('m1', 'p1', 'p5'), row('m2', 'p3', 'p4')]],
    ['対戦が消えた', () => [row('m2', 'p3', 'p4')]],
  ])('%s: その対戦の入力だけを取り消して知らせる', async (_label, next) => {
    const a = await open();
    act(() => a.current.updateEdit('m1', 'winnerId', 'p1'));
    act(() => a.current.updateEdit('m2', 'note', '残る'));

    server.matches = next();
    await refresh();

    expect(a.current.notice).toBe(EDIT_CONFLICT_MESSAGES.matchChanged);
    expect(a.current.matchReplaced).toBe(false);
    expect(a.current.edits.get('m1')?.winnerId ?? null).toBeNull();
    expect(a.current.edits.get('m2')?.note).toBe('残る');
    await act(async () => void (await a.current.saveResults()));
    expect(bodiesTo(RESULTS_URL)[0].changes.map((c: { id: string }) => c.id)).toEqual(['m2']);
  });

  test('左右の入れ替えだけなら，入力は残る', async () => {
    const a = await open();
    act(() => a.current.updateEdit('m1', 'winnerId', 'p1'));
    server.matches = [row('m1', 'p2', 'p1'), row('m2', 'p3', 'p4')];
    await refresh();
    expect(a.current.edits.get('m1')?.winnerId).toBe('p1');
    expect(a.current.notice).toBeNull();
  });

  test('未保存の入力が無ければ，知らせずに最新にする', async () => {
    const a = await open();
    server.matches = [row('m1', 'p1', 'p5')];
    await refresh();
    expect(a.current.notice).toBeNull();
    expect(a.current.matches.map((m) => [m.player1_id, m.player2_id])).toEqual([['p1', 'p5']]);
  });

  test('保存して初めて分かった（409 の players）ときも，取り消して知らせる', async () => {
    const a = await open();
    act(() => a.current.updateEdit('m1', 'winnerId', 'p1'));
    server.matches = [row('m1', 'p1', 'p5'), row('m2', 'p3', 'p4')];
    respond[RESULTS_URL] = () =>
      res({ error: 'x', conflicts: [{ id: 'm1', field: 'players' }] }, 409);
    await act(async () => expect(await a.current.saveResults()).toBe(false));
    expect(a.current.notice).toBe(EDIT_CONFLICT_MESSAGES.matchChanged);
    expect(a.current.edits.get('m1')?.winnerId).toBeNull();
  });

  test('別の対戦の衝突と同時でも，入力を取り消したことを知らせる', async () => {
    const a = await open();
    act(() => a.current.updateEdit('m1', 'winnerId', 'p1'));
    act(() => a.current.updateEdit('m2', 'note', '自分'));
    server.matches = [row('m1', 'p1', 'p5'), row('m2', 'p3', 'p4', { note: '相手' })];
    respond[RESULTS_URL] = () =>
      res(
        {
          error: 'x',
          conflicts: [
            { id: 'm1', field: 'players' },
            { id: 'm2', field: 'note', current: '相手' },
          ],
        },
        409,
      );
    await act(async () => void (await a.current.saveResults()));

    expect(a.current.edits.get('m1')?.winnerId).toBeNull();
    expect(a.current.resultConflictLabel('m2', 'note')).toBe('相手');
    expect(a.current.notice).toContain(EDIT_CONFLICT_MESSAGES.matchChanged);
  });
});

describe('別の試合に替わった', () => {
  const edits: [string, (hook: Awaited<ReturnType<typeof open>>) => void][] = [
    ['結果', (hook) => hook.current.updateEdit('m1', 'note', 'メモ')],
    ['組み合わせ', (hook) => hook.current.deletePair('m1')],
  ];
  const others = () => [row('m8', 'p5', 'p6'), row('m9', 'p7', 'p8')];
  const moved = () => server.matches.map((m) => ({ ...m, match_no: 2 }));

  describe.each(edits)('未保存の%sがある', (_label, edit) => {
    test.each<[string, () => Row[]]>([
      ['別のペアだけになった', others],
      ['自分のペアがすべて別の番号へ移り，ここは空', moved],
      ['自分のペアが別の番号へ移り，ここに別の試合が入った', () => [...others(), ...moved()]],
    ])('%s: 編集と保存を止める', async (_case, next) => {
      const a = await open();
      act(() => edit(a));
      server.matches = next();
      await refresh();

      expect(a.current.matchReplaced).toBe(true);
      await act(async () => {
        expect(await a.current.saveResults()).toBe(false);
        expect(await a.current.savePairing()).toBe(false);
      });
      expect(bodiesTo(RESULTS_URL)).toEqual([]);
      expect(bodiesTo(PAIRINGS_URL)).toEqual([]);
    });

    test('1 組でも残っていれば止めない', async () => {
      const a = await open();
      act(() => edit(a));
      server.matches = [row('m2', 'p3', 'p4'), row('m9', 'p7', 'p8')];
      await refresh();
      expect(a.current.matchReplaced).toBe(false);
    });

    test('いったん空になり，その後に別の試合が入ったときも止める', async () => {
      const a = await open();
      act(() => edit(a));
      server.matches = [];
      await refresh();
      expect(a.current.matchReplaced).toBe(false);
      server.matches = others();
      await refresh();
      expect(a.current.matchReplaced).toBe(true);
    });
  });

  test('未保存の入力が無ければ，止めずに最新の内容を出す', async () => {
    const a = await open();
    server.matches = others();
    await refresh();
    expect(a.current.matchReplaced).toBe(false);
    expect(a.current.matches.map((m) => m.id)).toEqual(['m8', 'm9']);
    expect([...a.current.pairingEdits.keys()]).toEqual(['m8', 'm9']);
  });

  test('保存して初めて分かった（409 の今の組み合わせが別の試合）ときも止める', async () => {
    const a = await open();
    act(() => a.current.selectRestPlayer('p5'));
    server.matches = others();
    respond[PAIRINGS_URL] = () =>
      res(
        {
          error: 'x',
          current: { pairs: { m8: ['p5', 'p6'], m9: ['p7', 'p8'] }, restPlayerId: null },
        },
        409,
      );
    await act(async () => expect(await a.current.savePairing()).toBe(false));
    expect(a.current.matchReplaced).toBe(true);
    expect(a.current.saving).toBe(false);
  });
});

// 仕様: 画面に出ていたほかの人の保存は，自分が操作した時点で「見たうえでの操作」とみなし，衝突にしない
describe('ほかの人の保存を見たうえでの組み合わせの操作', () => {
  type Hook = Awaited<ReturnType<typeof open>>;

  /** 本物の API と同じく，expected が今の保存済みの内容と違えば 409 で今の内容を返す */
  beforeEach(() => {
    respond[PAIRINGS_URL] = () => {
      const current = {
        pairs: Object.fromEntries(server.matches.map((m) => [m.id, [m.player1_id, m.player2_id]])),
        restPlayerId: server.rest,
      };
      const { expected } = bodiesTo(PAIRINGS_URL).at(-1);
      const flat = ({ pairs, restPlayerId }: typeof current) =>
        JSON.stringify([Object.entries(pairs).map(String).sort(), restPlayerId]);
      return flat(expected) === flat(current)
        ? res({ success: true })
        : res({ error: 'x', current }, 409);
    };
  });

  function addPair(hook: Hook) {
    act(() => hook.current.selectAddPairPlayer('p5'));
    act(() => hook.current.selectAddPairPlayer('p6'));
  }
  function replacePlayer2(hook: Hook, playerId: string) {
    act(() => hook.current.selectReplacePosition('m1', 'player2'));
    act(() => hook.current.selectReplaceCandidate(playerId));
    act(() => hook.current.confirmReplacePlayer());
  }
  async function save(hook: Hook) {
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.current.savePairing();
    });
    return ok;
  }

  type RestoreCase = {
    label: string;
    othersSave: () => void;
    restore: (hook: Hook) => void;
    read: (hook: Hook) => string | null | undefined;
    restored: string | null;
    body: object;
  };
  test.each<RestoreCase>([
    {
      label: '休みの解除',
      othersSave: () => {
        server.rest = 'p7';
      },
      restore: (hook) => act(() => hook.current.clearRest()),
      read: (hook) => hook.current.restPlayerId,
      restored: null,
      body: {
        expected: { pairs: { m1: ['p1', 'p2'], m2: ['p3', 'p4'] }, restPlayerId: 'p7' },
        restPlayerId: null,
        updates: [],
      },
    },
    {
      label: 'ペアの選手を元へ戻す操作',
      othersSave: () => {
        server.matches = [row('m1', 'p1', 'p7'), row('m2', 'p3', 'p4')];
      },
      restore: (hook) => replacePlayer2(hook, 'p2'),
      read: (hook) => hook.current.pairingEdits.get('m1')?.player2Id,
      restored: 'p2',
      body: {
        expected: { pairs: { m1: ['p1', 'p7'], m2: ['p3', 'p4'] }, restPlayerId: null },
        updates: [{ id: 'm1', player1Id: 'p1', player2Id: 'p2' }],
      },
    },
  ])('$label は相手の画面にも出て，見た内容を expected にして 1 回で保存できる', async (c) => {
    const a = await open();
    const b = await open();
    addPair(a);
    await relay();
    c.othersSave();
    await refresh();
    await relay();
    expect([c.read(a), c.read(b)]).toEqual(['p7', 'p7']);

    c.restore(a);
    await relay();
    expect([c.read(a), c.read(b)]).toEqual([c.restored, c.restored]);
    expect(b.current.newPairs).toEqual([{ player1Id: 'p5', player2Id: 'p6' }]);

    expect(await save(a)).toBe(true);
    expect(bodiesTo(PAIRINGS_URL)).toEqual([expect.objectContaining(c.body)]);
  });

  test('ほかの人が保存した後に何も操作していなければ，衝突になる', async () => {
    const a = await open();
    addPair(a);
    server.rest = 'p7';
    await refresh();
    expect(await save(a)).toBe(false);
  });

  test('操作の後に入った別の変更は 409 になり，もう一度保存すると自分の値になる', async () => {
    const a = await open();
    addPair(a);
    server.rest = 'p7';
    await refresh();
    act(() => a.current.clearRest());
    server.matches = [server.matches[0], row('m2', 'p3', 'p8')];
    await refresh();

    expect(await save(a)).toBe(false);
    expect(bodiesTo(PAIRINGS_URL)[0].expected).toEqual({
      pairs: { m1: ['p1', 'p2'], m2: ['p3', 'p4'] },
      restPlayerId: 'p7',
    });
    expect(a.current.restPlayerId).toBeNull();
    expect(await save(a)).toBe(true);
    expect(bodiesTo(PAIRINGS_URL)[1]).toMatchObject({
      restPlayerId: null,
      updates: [],
      inserts: [{ player1Id: 'p5', player2Id: 'p6' }],
    });
  });

  test.each<[string, (hook: Hook) => void]>([
    ['自分が変えたペア', (hook) => replacePlayer2(hook, 'p5')],
    ['自分が削除予定にしたペア', (hook) => act(() => hook.current.deletePair('m1'))],
  ])('%sへの変更は見えていないので，その後に別の操作をしても衝突になる', async (_label, edit) => {
    const a = await open();
    edit(a);
    server.matches = [row('m1', 'p1', 'p7'), row('m2', 'p3', 'p4')];
    await refresh();
    act(() => a.current.selectRestPlayer('p8'));
    expect(await save(a)).toBe(false);
    expect(bodiesTo(PAIRINGS_URL)[0].expected.pairs.m1).toEqual(['p1', 'p2']);
    expect(await save(a)).toBe(true);
  });

  test('衝突を知らせた後に，編集を始めたときの内容へ戻すと，自分の変更として保存する', async () => {
    const a = await open();
    act(() => a.current.selectRestPlayer('p5'));
    server.rest = 'p7';
    expect(await save(a)).toBe(false);
    act(() => a.current.clearRest());
    expect(a.current.restPlayerId).toBeNull();
    expect(a.current.hasPairingChanges()).toBe(true);
    expect(await save(a)).toBe(true);
    expect(bodiesTo(PAIRINGS_URL)[1]).toMatchObject({
      expected: { restPlayerId: 'p7' },
      restPlayerId: null,
    });
  });
});

test('結果の衝突を知らせた後に，編集を始めたときの値へ戻すと，自分の変更として保存する', async () => {
  const a = await open();
  act(() => a.current.updateEdit('m1', 'winnerId', 'p1'));
  act(() => a.current.updateEdit('m1', 'cardDiff', '7'));
  server.matches = [row('m1', 'p1', 'p2', { winner_id: 'p2', card_diff: 4 }), server.matches[1]];
  const conflicts = [
    { id: 'm1', field: 'winnerId', current: 'p2' },
    { id: 'm1', field: 'cardDiff', current: 4 },
  ];
  respond[RESULTS_URL] = () => res({ error: 'x', conflicts }, 409);
  await act(async () => expect(await a.current.saveResults()).toBe(false));

  act(() => a.current.updateEdit('m1', 'winnerId', null));
  act(() => a.current.updateEdit('m1', 'cardDiff', ''));
  expect(a.current.edits.get('m1')).toEqual({ winnerId: null, cardDiff: '', note: '' });

  delete respond[RESULTS_URL];
  await act(async () => expect(await a.current.saveResults()).toBe(true));
  expect(bodiesTo(RESULTS_URL)[1].changes).toEqual([
    {
      id: 'm1',
      player1Id: 'p1',
      player2Id: 'p2',
      set: { winnerId: null, cardDiff: null },
      expected: { winnerId: 'p2', cardDiff: 4 },
    },
  ]);
});

describe('組み合わせの保存', () => {
  function addPair(hook: Awaited<ReturnType<typeof open>>, player1: string, player2: string) {
    act(() => hook.current.selectAddPairPlayer(player1));
    act(() => hook.current.selectAddPairPlayer(player2));
  }

  test('ほかの人の保存で取り直しても残り，409 で知らせ，もう一度保存すると自分の値になる', async () => {
    const a = await open();
    addPair(a, 'p5', 'p6');
    server.rest = 'p7';
    await refresh();
    expect(a.current.newPairs).toEqual([{ player1Id: 'p5', player2Id: 'p6' }]);
    expect(a.current.restPlayerId).toBe('p7');

    const pairs = { m1: ['p1', 'p2'], m2: ['p3', 'p4'] };
    respond[PAIRINGS_URL] = () => res({ error: 'x', current: { pairs, restPlayerId: 'p7' } }, 409);
    await act(async () => expect(await a.current.savePairing()).toBe(false));
    expect(bodiesTo(PAIRINGS_URL)[0].expected).toEqual({ pairs, restPlayerId: null });
    // 知らせは，今見ているモードの衝突だけを出す
    act(() => a.current.switchMode('pairing'));
    expect(a.current.notice).toBe(EDIT_CONFLICT_MESSAGES.notSaved);
    expect(a.current.pairingConflictLabel).toBe('選手1 vs 選手2，選手3 vs 選手4／休み: 選手7');
    expect(a.current.newPairs).toEqual([{ player1Id: 'p5', player2Id: 'p6' }]);

    delete respond[PAIRINGS_URL];
    await act(async () => expect(await a.current.savePairing()).toBe(true));
    expect(bodiesTo(PAIRINGS_URL)[1]).toMatchObject({
      expected: { pairs, restPlayerId: 'p7' },
      inserts: [{ player1Id: 'p5', player2Id: 'p6' }],
      restPlayerId: 'p7',
    });
  });

  test('全ペアが削除されて空になっただけなら，入力を残して保存し直せる', async () => {
    const a = await open();
    act(() => a.current.switchMode('pairing'));
    addPair(a, 'p5', 'p6');
    server.matches = [];
    await refresh();

    expect(a.current.matchReplaced).toBe(false);
    expect(a.current.newPairs).toEqual([{ player1Id: 'p5', player2Id: 'p6' }]);
    expect(a.current.hasPairingChanges()).toBe(true);

    respond[PAIRINGS_URL] = () =>
      res({ error: 'x', current: { pairs: {}, restPlayerId: null } }, 409);
    await act(async () => expect(await a.current.savePairing()).toBe(false));
    expect(a.current.pairingConflictLabel).toBe('ペアなし／休みなし');

    delete respond[PAIRINGS_URL];
    await act(async () => expect(await a.current.savePairing()).toBe(true));
    expect(bodiesTo(PAIRINGS_URL)[1]).toMatchObject({
      expected: { pairs: {}, restPlayerId: null },
      deletes: [],
      updates: [],
      inserts: [{ player1Id: 'p5', player2Id: 'p6' }],
    });
  });

  test('ほかの人の保存と重なって同じ選手が 2 か所に入るなら，API を呼ばずに止め，直せば保存できる', async () => {
    const a = await open();
    addPair(a, 'p5', 'p6');
    server.rest = 'p5';
    await refresh();

    await act(async () => expect(await a.current.savePairing()).toBe(false));
    expect(a.current.error).toBe(EDIT_CONFLICT_MESSAGES.duplicatePlayers);
    expect(a.current.saving).toBe(false);
    expect(bodiesTo(PAIRINGS_URL)).toEqual([]);
    expect(a.current.newPairs).toHaveLength(1);

    act(() => a.current.removeNewPair(0));
    addPair(a, 'p6', 'p7');
    await act(async () => expect(await a.current.savePairing()).toBe(true));
    expect(bodiesTo(PAIRINGS_URL)).toEqual([
      expect.objectContaining({
        inserts: [{ player1Id: 'p6', player2Id: 'p7' }],
        restPlayerId: 'p5',
      }),
    ]);
  });

  // 編集中にほかの人が保存した部分も，画面に出ている以上，自分の操作で編集を始めたときの内容へ戻せる
  test('編集中にほかの人が設定した休みを，自分の操作で解除できる', async () => {
    const a = await open();
    addPair(a, 'p5', 'p6');
    server.rest = 'p7';
    await refresh();
    expect(a.current.restPlayerId).toBe('p7');

    act(() => a.current.clearRest());

    expect(a.current.restPlayerId).toBeNull();
    expect(a.current.newPairs).toHaveLength(1);
  });

  test('編集中にほかの人が変えたペアを，自分の操作で元の選手に戻せる', async () => {
    const a = await open();
    addPair(a, 'p5', 'p6');
    server.matches = [row('m1', 'p1', 'p7'), row('m2', 'p3', 'p4')];
    await refresh();
    expect(a.current.pairingEdits.get('m1')).toEqual({ player1Id: 'p1', player2Id: 'p7' });

    act(() => a.current.selectReplacePosition('m1', 'player2'));
    act(() => a.current.selectReplaceCandidate('p2'));
    act(() => a.current.confirmReplacePlayer());

    expect(a.current.pairingEdits.get('m1')).toEqual({ player1Id: 'p1', player2Id: 'p2' });
  });

  test('同じ内容をほかの人が先に保存していたら，衝突にせず保存できたことにする', async () => {
    const a = await open();
    act(() => a.current.selectRestPlayer('p5'));
    server.rest = 'p5';
    respond[PAIRINGS_URL] = () =>
      res(
        {
          error: 'x',
          current: { pairs: { m1: ['p1', 'p2'], m2: ['p3', 'p4'] }, restPlayerId: 'p5' },
        },
        409,
      );
    await act(async () => expect(await a.current.savePairing()).toBe(true));
    act(() => a.current.switchMode('pairing'));
    expect(a.current.notice).toBeNull();
    expect(a.current.hasPairingChanges()).toBe(false);
  });

  test('相手が保存すると，共有していた入力は両方の画面で片付く', async () => {
    const a = await open();
    const b = await open();
    addPair(a, 'p5', 'p6');
    await relay();
    server.matches = [...server.matches, row('m3', 'p5', 'p6')];
    await act(async () => expect(await a.current.savePairing()).toBe(true));
    await relay();
    await refresh();
    for (const hook of [a, b]) {
      expect(hook.current.newPairs).toEqual([]);
      expect([...hook.current.pairingEdits.keys()]).toEqual(['m1', 'm2', 'm3']);
      expect(hook.current.hasPairingChanges()).toBe(false);
    }
  });
});

/**
 * 仕様（SPEC_01「試合単位の削除」/ Issue #414）: 「削除」を押したら，書き込みの前に最新の内容を取り直し，
 * 確認を開いた時点の対戦（ID の一覧）と照らし合わせる．違っていれば何も削除しない
 */
describe('試合の削除の前の照合', () => {
  const CONFIRMED = ['m1', 'm2'];

  /** 書き込みのリクエスト（送った順の [メソッド, URL, ボディ]） */
  const writes = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')
      .map(([url, init]) => [
        init!.method,
        String(url),
        init!.body ? JSON.parse(init!.body as string) : null,
      ]);
  const WRITES_OF_WHOLE_MATCH = [
    ['DELETE', '/api/matches/m1', null],
    ['DELETE', '/api/matches/m2', null],
    ['DELETE', '/api/match-rests', { date: DATE, matchNo: 1 }],
    ['PUT', '/api/matches/shift', { date: DATE }],
  ];

  async function remove(hook: Awaited<ReturnType<typeof open>>, ids = CONFIRMED) {
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.current.deleteMatch(ids);
    });
    return ok;
  }

  /** GET の応答を差し替える（null を返したものは元の応答のまま） */
  function overrideGet(respondTo: (path: string) => Promise<Response> | null) {
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) =>
      (init?.method ? null : respondTo(String(url))) ?? base(url, init),
    );
    return () => vi.mocked(fetch).mockImplementation(base);
  }

  test('対戦が変わっていなければ，対戦 → 休み → 番号詰めの順に送り，true を返す', async () => {
    const a = await open();
    expect(await remove(a)).toBe(true);
    expect(writes()).toEqual(WRITES_OF_WHOLE_MATCH);
    expect(a.current.error).toBeNull();
    expect(a.current.matchReplaced).toBe(false);
  });

  test.each<[string, () => void]>([
    ['休みだけが変わった', () => (server.rest = 'p5')],
    ['対戦の並び順だけが変わった', () => server.matches.reverse()],
    ['別の番号の試合だけが増えた', () => server.matches.push(row('m9', 'p5', 'p6', { match_no: 2 }))],
  ])('%sときは削除する', async (_case, change) => {
    const a = await open();
    change();
    expect(await remove(a)).toBe(true);
    expect(writes()).toHaveLength(4);
    expect(writes()).toEqual(expect.arrayContaining(WRITES_OF_WHOLE_MATCH));
  });

  // 変更の知らせは流さない（画面には確認した対戦が出たままで，取り直しで初めて分かる）
  describe('変更の知らせがまだ画面に届いていない', () => {
    const others = () => [row('m8', 'p5', 'p6'), row('m9', 'p7', 'p8')];
    const moved = () => server.matches.map((m) => ({ ...m, match_no: 2 }));

    test.each<[string, () => Row[]]>([
      ['すべて別の対戦に替わった', others],
      ['番号がずれて別の試合に替わった', () => [...others(), ...moved()]],
      ['すべて削除されて空になった', () => []],
    ])('%s: 何も書き込まず，削除用の知らせを出して編集を止める', async (_case, next) => {
      const a = await open();
      server.matches = next();

      expect(await remove(a)).toBe(false);

      expect(writes()).toEqual([]);
      expect(a.current.matchReplaced).toBe(true);
      expect(a.current.matchReplacedMessage).toBe(EDIT_CONFLICT_MESSAGES.matchReplacedOnDelete);
      expect(a.current.saving).toBe(false);
      // 替わった後の試合の ID を渡しても，この画面からは削除できない
      expect(await remove(a, server.matches.map((m) => m.id))).toBe(false);
      expect(writes()).toEqual([]);
    });

    test('入力途中の内容があるときに別の試合に替わっても，削除用の知らせにする', async () => {
      const a = await open();
      act(() => a.current.updateEdit('m1', 'note', 'メモ'));
      server.matches = others();

      expect(await remove(a)).toBe(false);

      expect(writes()).toEqual([]);
      expect(a.current.matchReplaced).toBe(true);
      expect(a.current.matchReplacedMessage).toBe(EDIT_CONFLICT_MESSAGES.matchReplacedOnDelete);
    });

    test.each<[string, () => Row[]]>([
      ['一部が別の対戦に替わった', () => [row('m1', 'p1', 'p2'), row('m9', 'p5', 'p6')]],
      ['対戦が増えた', () => [...server.matches, row('m9', 'p5', 'p6')]],
      ['対戦が減った', () => [row('m1', 'p1', 'p2')]],
    ])('%s: 何も書き込まず，最新の内容を出し，確かめ直せば削除できる', async (_case, next) => {
      const a = await open();
      server.matches = next();
      const ids = server.matches.map((m) => m.id);

      expect(await remove(a)).toBe(false);

      expect(writes()).toEqual([]);
      expect(a.current.error).toBe(EDIT_CONFLICT_MESSAGES.matchChangedOnDelete);
      expect(a.current.matchReplaced).toBe(false);
      expect(a.current.matches.map((m) => m.id)).toEqual(ids);

      expect(await remove(a, ids)).toBe(true);
      expect(writes().map(([, url]) => url)).toEqual([
        ...ids.map((id) => `/api/matches/${id}`),
        '/api/match-rests',
        '/api/matches/shift',
      ]);
      expect(a.current.error).toBeNull();
    });
  });

  describe('最新の内容を取り直せない', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    const targets = [
      ['対戦', '/api/matches?'],
      ['選手', '/api/players'],
      ['休み', '/api/match-rests?'],
    ];
    const failures: [string, () => Promise<Response>][] = [
      ['通信断', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['500', () => Promise.resolve(res({ error: 'NG' }, 500))],
    ];

    describe.each(targets)('%s', (_target, prefix) => {
      test.each(failures)('%s: 何も書き込まずに知らせ，直ればもう一度削除できる', async (_label, fail) => {
        const a = await open();
        const restore = overrideGet((path) => (path.startsWith(prefix) ? fail() : null));

        expect(await remove(a)).toBe(false);

        expect(writes()).toEqual([]);
        expect(a.current.error).toBe(EDIT_CONFLICT_MESSAGES.deleteCheckFailed);
        expect(a.current.matchReplaced).toBe(false);
        expect(a.current.saving).toBe(false);

        restore();
        expect(await remove(a)).toBe(true);
        expect(writes()).toEqual(WRITES_OF_WHOLE_MATCH);
        expect(a.current.error).toBeNull();
      });
    });

    test('先に始まっていた取り直しが間に届いても，削除のための取り直しに失敗したら削除しない', async () => {
      const a = await open();
      const waiting: { resolve: (r: Response) => void; reject: (e: Error) => void }[] = [];
      overrideGet((path) =>
        path.startsWith('/api/matches?')
          ? new Promise((resolve, reject) => waiting.push({ resolve, reject }))
          : null,
      );
      act(() => void a.current.reload(true));
      let deleting!: Promise<boolean>;
      act(() => {
        deleting = a.current.deleteMatch(CONFIRMED);
      });
      await waitFor(() => expect(waiting).toHaveLength(2));

      await act(async () => {
        waiting[0].resolve(res(server.matches));
        await new Promise((resolve) => setTimeout(resolve, 0));
        waiting[1].reject(new Error('network down'));
        expect(await deleting).toBe(false);
      });

      expect(writes()).toEqual([]);
      expect(a.current.error).toBe(EDIT_CONFLICT_MESSAGES.deleteCheckFailed);
    });
  });

  // 確認した対戦の一覧は，1 回目と同じもの（自分が消した対戦を含む）を渡す
  describe('自分の削除が途中で失敗した後のやり直し', () => {
    const ALL = ['m1', 'm2', 'm3'];
    const CLEANUP = WRITES_OF_WHOLE_MATCH.slice(2);
    const deleteOf = (id: string) => ['DELETE', `/api/matches/${id}`, null];
    const serverError = () => res({ error: 'NG' }, 500);
    const disconnected = (): Response => {
      throw new TypeError('Failed to fetch');
    };
    const removeRow = (id: string) => {
      server.matches = server.matches.filter((m) => m.id !== id);
    };

    beforeEach(() => {
      server.matches = [row('m1', 'p1', 'p2'), row('m2', 'p3', 'p4'), row('m3', 'p5', 'p6')];
      for (const id of ALL) succeed(id);
    });

    /** 対戦の削除を成功させる（サーバーの内容からも消す） */
    function succeed(id: string) {
      respond[`/api/matches/${id}`] = () => {
        removeRow(id);
        return res({ success: true });
      };
    }

    /** 1 回目の削除を url への書き込みで失敗させ，応答を元に戻す．ここまでの書き込みは記録から消す */
    async function failFirst(url: string, response: () => Response, message: string) {
      const a = await open();
      const original = respond[url];
      respond[url] = response;

      expect(await remove(a, ALL)).toBe(false);

      expect(writes().at(-1)?.[1]).toBe(url);
      expect(a.current.error).toBe(message);
      expect(a.current.matchReplaced).toBe(false);
      expect(a.current.saving).toBe(false);
      if (original) respond[url] = original;
      else delete respond[url];
      vi.mocked(fetch).mockClear();
      return a;
    }

    /** m1 は消え，m2 の削除がサーバーのエラーで失敗し，m3 は送っていない状態にする */
    const failAtSecond = () => failFirst('/api/matches/m2', serverError, 'NG');

    async function expectCompleted(a: Awaited<ReturnType<typeof open>>, expected: unknown[]) {
      expect(await remove(a, ALL)).toBe(true);
      expect(writes()).toEqual(expected);
      expect(a.current.error).toBeNull();
      expect(a.current.matchReplaced).toBe(false);
    }

    test('対戦の削除が途中で失敗しても，残りの対戦・休み・番号詰めを続ける', async () => {
      const a = await failAtSecond();
      await expectCompleted(a, [deleteOf('m2'), deleteOf('m3'), ...CLEANUP]);
    });

    test('やり直しがまた途中で失敗しても，次のやり直しで続けられる', async () => {
      const a = await failAtSecond();
      respond['/api/matches/m3'] = serverError;
      expect(await remove(a, ALL)).toBe(false);
      expect(a.current.error).toBe('NG');

      succeed('m3');
      vi.mocked(fetch).mockClear();
      await expectCompleted(a, [deleteOf('m3'), ...CLEANUP]);
    });

    test.each<[string, string, () => Response, string]>([
      ['休みの削除がエラー', '/api/match-rests', serverError, 'NG'],
      ['休みの削除で通信断', '/api/match-rests', disconnected, 'Failed to fetch'],
      ['番号詰めで通信断', '/api/matches/shift', disconnected, 'Failed to fetch'],
    ])('対戦を消し終えた後の%s: 休みの削除と番号詰めだけを送る', async (_case, url, response, message) => {
      const a = await failFirst(url, response, message);
      expect(server.matches).toEqual([]);
      await expectCompleted(a, CLEANUP);
    });

    test.each<[string, string, string[]]>([
      ['途中の対戦', 'm2', ['m3']],
      ['最後の対戦', 'm3', []],
    ])('%sの削除が，サーバーでは成功して応答だけ通信断になっても続けられる', async (_case, id, rest) => {
      const deletedButDisconnected = () => {
        removeRow(id);
        return disconnected();
      };
      const a = await failFirst(`/api/matches/${id}`, deletedButDisconnected, 'Failed to fetch');
      await expectCompleted(a, [...rest.map(deleteOf), ...CLEANUP]);
    });

    test.each<[string, () => void]>([
      ['ペアを足した', () => server.matches.push(row('m9', 'p7', 'p8'))],
      ['残りの一部を消した', () => removeRow('m3')],
    ])('その間にほかの人が%sときは，何も書き込まずに確かめ直してもらう', async (_case, change) => {
      const a = await failAtSecond();
      change();

      expect(await remove(a, ALL)).toBe(false);

      expect(writes()).toEqual([]);
      expect(a.current.error).toBe(EDIT_CONFLICT_MESSAGES.matchChangedOnDelete);
      expect(a.current.matchReplaced).toBe(false);
    });

    const others = () => [row('m8', 'p5', 'p6'), row('m9', 'p7', 'p8')];
    const failAtRest = () => failFirst('/api/match-rests', serverError, 'NG');

    test.each<[string, () => ReturnType<typeof open>, () => Row[]]>([
      ['対戦の途中で失敗した後に，残りがすべて消された', failAtSecond, () => []],
      ['対戦の途中で失敗した後に，別の試合に替わった', failAtSecond, others],
      ['対戦を消し終えた後に，別の試合に替わった', failAtRest, others],
    ])('%sときは，何も書き込まずに編集を止める', async (_case, fail, next) => {
      const a = await fail();
      server.matches = next();

      expect(await remove(a, ALL)).toBe(false);

      expect(writes()).toEqual([]);
      expect(a.current.matchReplaced).toBe(true);
      expect(a.current.matchReplacedMessage).toBe(EDIT_CONFLICT_MESSAGES.matchReplacedOnDelete);
    });

    // サーバーがエラーを返した対戦は，自分では消していない
    test('最後の対戦の削除がエラーになった後に，その対戦をほかの人が消したときも，何も書き込まない', async () => {
      const a = await failFirst('/api/matches/m3', serverError, 'NG');
      removeRow('m3');

      expect(await remove(a, ALL)).toBe(false);

      expect(writes()).toEqual([]);
    });
  });
});
