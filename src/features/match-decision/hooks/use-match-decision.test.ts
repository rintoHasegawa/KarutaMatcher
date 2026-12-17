import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_NO_MESSAGES } from '@/constants/messages';

import type { MatchPlayer } from '../utils/types';

import { SESSION_KEY } from './match-decision-session';
import { useMatchDecision } from './use-match-decision';

// apiFetch はグローバル fetch へ引数をそのまま透過するモックにする
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

const NEXT_NO_PATH = '/api/matches/next-match-no';
const SAVE_PATH = '/api/matches';

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p4', name: '高橋美咲', rank: 'D', grade_option_id: null, name_kana: '', is_active: true },
];
const allIds = new Set(players.map((p) => p.id));

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function ngRes(error = '保存に失敗しました') {
  return { ok: false, json: async () => ({ error }) } as Response;
}

/** 保存できる状態（対戦ペアが決まっている状態）を sessionStorage から復元させる */
function seedDecidedPairs() {
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      pairs: [
        { player1Id: 'p1', player2Id: 'p2', note: '' },
        { player1Id: 'p3', player2Id: 'p4', note: '' },
      ],
      lockedIndices: [],
      restPlayerId: null,
      restLocked: false,
      referencePeriod: { type: 'all' },
      searchTimeLimit: 3000,
    }),
  );
}

type Handlers = {
  /** next-match-no への i 回目（0 始まり）の要求への応答 */
  nextNo: (callIndex: number) => Promise<Response>;
  /** 保存（POST /api/matches）への応答 */
  save: () => Promise<Response>;
};

function mockApi(handlers: Handlers) {
  let nextNoCalls = 0;
  (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
    const u = String(url);
    if (u.startsWith(NEXT_NO_PATH)) return handlers.nextNo(nextNoCalls++);
    if (u === SAVE_PATH) return handlers.save();
    return Promise.reject(new Error(`unexpected url: ${u}`));
  });
}

function nextNoCallCount() {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) =>
    String(url).startsWith(NEXT_NO_PATH),
  ).length;
}

// 仕様（Issue #192）: 「対戦を決める」画面に次に保存される試合番号を表示し，
// 保存に成功したら番号を取り直して次の番号へ進める．保存に失敗したら取り直さない．
describe('useMatchDecision の試合番号', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  test('今日の日付の次の試合番号を返す', async () => {
    mockApi({ nextNo: async () => okRes({ matchNo: 3 }), save: async () => okRes({}) });

    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));

    await waitFor(() => expect(result.current.nextMatchNo).toBe(3));
    expect(result.current.matchNoError).toBeNull();
    expect(result.current.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const firstUrl = String((fetch as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(firstUrl).toBe(`${NEXT_NO_PATH}?date=${result.current.today}`);
  });

  test('保存に成功すると番号を取り直し，次の番号を返す', async () => {
    seedDecidedPairs();
    let current = 3;
    mockApi({
      nextNo: async () => okRes({ matchNo: current }),
      save: async () => {
        current += 1;
        return okRes({});
      },
    });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(3));
    const before = nextNoCallCount();

    let saved = false;
    await act(async () => {
      saved = await result.current.saveMatches();
    });

    expect(saved).toBe(true);
    await waitFor(() => expect(result.current.nextMatchNo).toBe(4));
    // 保存時の採番 1 回に加えて，表示用の取り直しが 1 回走る
    expect(nextNoCallCount()).toBe(before + 2);
    expect(result.current.matchNoError).toBeNull();
  });

  test('保存後の取り直し中は番号を返さない（前の番号を出し続けない）', async () => {
    seedDecidedPairs();
    let releaseRefresh: (res: Response) => void = () => {};
    mockApi({
      nextNo: (i) => {
        // 0: 初回表示，1: 保存時の採番，2: 保存後の取り直し（保留にする）
        if (i === 2) return new Promise<Response>((resolve) => { releaseRefresh = resolve; });
        return Promise.resolve(okRes({ matchNo: 3 }));
      },
      save: async () => okRes({}),
    });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(3));

    await act(async () => {
      await result.current.saveMatches();
    });

    expect(result.current.nextMatchNo).toBeNull();
    expect(result.current.matchNoError).toBeNull();

    await act(async () => {
      releaseRefresh(okRes({ matchNo: 4 }));
    });
    expect(result.current.nextMatchNo).toBe(4);
  });

  test('保存に失敗したら番号を取り直さず，表示中の番号のままにする', async () => {
    seedDecidedPairs();
    mockApi({
      nextNo: async () => okRes({ matchNo: 3 }),
      save: async () => ngRes('保存に失敗しました'),
    });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(3));
    const before = nextNoCallCount();

    let saved = true;
    await act(async () => {
      saved = await result.current.saveMatches();
    });

    expect(saved).toBe(false);
    expect(result.current.error).toBe('保存に失敗しました');
    // 保存時の採番の 1 回だけで，表示用の取り直しはしない
    expect(nextNoCallCount()).toBe(before + 1);
    expect(result.current.nextMatchNo).toBe(3);
  });

  test('保存時の通信エラーでも番号を取り直さない', async () => {
    seedDecidedPairs();
    mockApi({
      nextNo: async () => okRes({ matchNo: 3 }),
      save: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(3));
    const before = nextNoCallCount();

    await act(async () => {
      await result.current.saveMatches();
    });

    expect(nextNoCallCount()).toBe(before + 1);
    expect(result.current.nextMatchNo).toBe(3);
  });

  test('対戦ペアが無く保存できないときも番号を取り直さない', async () => {
    mockApi({ nextNo: async () => okRes({ matchNo: 3 }), save: async () => okRes({}) });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(3));
    const before = nextNoCallCount();

    let saved = true;
    await act(async () => {
      saved = await result.current.saveMatches();
    });

    expect(saved).toBe(false);
    expect(nextNoCallCount()).toBe(before);
    expect(result.current.nextMatchNo).toBe(3);
  });

  test('次の番号の取得に失敗したら matchNoError に fetchFailed を返し，番号は null', async () => {
    mockApi({ nextNo: async () => ngRes('失敗'), save: async () => okRes({}) });

    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));

    await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));
    expect(result.current.nextMatchNo).toBeNull();
    // 番号取得の失敗は保存エラー（error）とは別に返す
    expect(result.current.error).toBeNull();
  });

  test('保存後の取り直しに失敗したら matchNoError を返し，番号は null', async () => {
    seedDecidedPairs();
    mockApi({
      nextNo: async (i) => (i === 2 ? ngRes('失敗') : okRes({ matchNo: 3 })),
      save: async () => okRes({}),
    });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(3));

    await act(async () => {
      await result.current.saveMatches();
    });

    await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));
    expect(result.current.nextMatchNo).toBeNull();
    expect(result.current.error).toBeNull();
  });
});

// Issue #207: 団体戦はペアと同時に保存する（teams と各ペアの teamIndex）
describe('useMatchDecision の団体戦', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  function savedBody() {
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls.find(([url]) => String(url) === SAVE_PATH);
    return JSON.parse(String((call?.[1] as RequestInit).body));
  }

  test('団体戦を作って保存すると teams と teamIndex を送り，個人戦のペアには teamIndex を付けない', async () => {
    seedDecidedPairs();
    mockApi({ nextNo: async () => okRes({ matchNo: 1 }), save: async () => okRes({}) });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(1));

    act(() => result.current.createTeamGroup([1], '東京', '大阪'));
    expect(result.current.teamGroups).toHaveLength(1);

    await act(async () => {
      await result.current.saveMatches();
    });

    const body = savedBody();
    expect(body.teams).toEqual([{ team1Name: '東京', team2Name: '大阪' }]);
    expect(body.pairs[0]).not.toHaveProperty('teamIndex');
    expect(body.pairs[1].teamIndex).toBe(0);
    // 保存後は団体戦も消える
    expect(result.current.teamGroups).toEqual([]);
  });

  test('左右を入れ替えたペアは入れ替えた向きで保存する（player1 がチーム A）', async () => {
    seedDecidedPairs();
    mockApi({ nextNo: async () => okRes({ matchNo: 1 }), save: async () => okRes({}) });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(1));

    act(() => result.current.createTeamGroup([0], '東京', '大阪'));
    act(() => result.current.swapPairSides(0));
    await act(async () => {
      await result.current.saveMatches();
    });

    expect(savedBody().pairs[0]).toMatchObject({ player1Id: 'p2', player2Id: 'p1', teamIndex: 0 });
  });

  test('団体戦が無ければ teams を送らない（個人戦だけの保存は従来どおり）', async () => {
    seedDecidedPairs();
    mockApi({ nextNo: async () => okRes({ matchNo: 1 }), save: async () => okRes({}) });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(1));

    await act(async () => {
      await result.current.saveMatches();
    });

    const body = savedBody();
    expect(body).not.toHaveProperty('teams');
    expect(body.pairs.every((p: Record<string, unknown>) => !('teamIndex' in p))).toBe(true);
  });

  test('最後の 1 組を外した団体戦は消え，保存に含めない', async () => {
    seedDecidedPairs();
    mockApi({ nextNo: async () => okRes({ matchNo: 1 }), save: async () => okRes({}) });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(1));

    act(() => result.current.createTeamGroup([0], '東京', '大阪'));
    act(() => result.current.removePairFromTeamGroup(0));
    expect(result.current.teamGroups).toEqual([]);

    await act(async () => {
      await result.current.saveMatches();
    });
    expect(savedBody()).not.toHaveProperty('teams');
  });

  test('団体戦は sessionStorage から復元される', async () => {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        pairs: [
          { player1Id: 'p1', player2Id: 'p2', note: '', teamGroupId: 'g1' },
          { player1Id: 'p3', player2Id: 'p4', note: '' },
        ],
        lockedIndices: [],
        restPlayerId: null,
        restLocked: false,
        referencePeriod: { type: 'all' },
        searchTimeLimit: 3000,
        teamGroups: [{ id: 'g1', team1Name: '東京', team2Name: '大阪' }],
      }),
    );
    mockApi({ nextNo: async () => okRes({ matchNo: 1 }), save: async () => okRes({}) });
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(1));

    expect(result.current.teamGroups).toEqual([{ id: 'g1', team1Name: '東京', team2Name: '大阪' }]);
    expect(result.current.decidedPairs[0].teamGroupId).toBe('g1');
    expect(result.current.decidedPairs[1].teamGroupId).toBeUndefined();
  });
});
