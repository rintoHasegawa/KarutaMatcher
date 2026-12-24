import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { DEFAULT_SEARCH_TIME_LIMIT_MS, SEARCH_TIME_OPTIONS } from '@/constants/match';
import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { MATCH_NO_MESSAGES } from '@/constants/messages';
import {
  createMatchDraftServer,
  draftOf,
  draftPair,
  draftPlayer,
  jsonRes,
  MatchDraftTestProvider,
  pid,
} from '@/test-utils/match-draft';

import { useMatchDecision } from './use-match-decision';

const NEXT_NO_PATH = '/api/matches/next-match-no';
const [P1, P2, P3, P4, P5] = [1, 2, 3, 4, 5].map(pid);
const G1 = { id: pid(201), team1Name: '東京', team2Name: '大阪' };

/** 保存できる状態（全員のペアが決まっている下書き） */
const DECIDED = draftOf({
  participantIds: [P1, P2, P3, P4],
  pairs: [draftPair(P1, P2), draftPair(P3, P4)],
});

let server: ReturnType<typeof createMatchDraftServer>;
/** next-match-no への i 回目（0 始まり）の要求への応答 */
let nextNo: (callIndex: number) => Response | Promise<Response>;

function nextNoCallCount() {
  return vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith(NEXT_NO_PATH)).length;
}

/** 下書きと試合番号を読み終えたところまで進める */
async function setup(draft = DECIDED, { waitNextNo = true } = {}) {
  server = createMatchDraftServer({ players: [1, 2, 3, 4, 5].map((n) => draftPlayer(n)), draft });
  const { result } = renderHook(() => useMatchDecision([], []), { wrapper: MatchDraftTestProvider });
  await waitFor(() => expect(result.current.allPlayers).toHaveLength(5));
  if (waitNextNo) await waitFor(() => expect(result.current.nextMatchNo).not.toBeNull());
  return result;
}

type Hook = Awaited<ReturnType<typeof setup>>;

async function save(result: Hook): Promise<boolean> {
  let saved = false;
  await act(async () => {
    saved = await result.current.saveMatches();
  });
  return saved;
}

/** 操作して，サーバーに届くまで待つ */
async function operate(result: Hook, run: (hook: Hook['current']) => void) {
  act(() => run(result.current));
  await waitFor(() => expect(result.current.hasPending).toBe(false));
}

beforeEach(() => {
  sessionStorage.clear();
  nextNo = () => jsonRes({ matchNo: 3 });
  let nextNoCalls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) =>
      String(url).startsWith(NEXT_NO_PATH)
        ? nextNo(nextNoCalls++)
        : (server.handle(url, init) ?? Promise.reject(new Error(`unexpected url: ${url}`))),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

// 仕様（Issue #192）: 「対戦を決める」画面に次に保存される試合番号を表示し，
// 保存に成功したら番号を取り直して次の番号へ進める．保存に失敗したら取り直さない．
describe('useMatchDecision の試合番号', () => {
  test('今日の日付の次の試合番号を返す', async () => {
    const result = await setup();

    expect(result.current.nextMatchNo).toBe(3);
    expect(result.current.matchNoError).toBeNull();
    expect(result.current.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(fetch).toHaveBeenCalledWith(`${NEXT_NO_PATH}?date=${result.current.today}`, expect.anything());
  });

  test('保存に成功すると番号を 1 回取り直し（取り直し中は前の番号を出さない），次の番号を返す', async () => {
    let release: (res: Response) => void = () => {};
    // 採番はサーバーが行うため，2 回目（1）は保存後の表示の取り直し
    nextNo = (i) => (i === 0 ? jsonRes({ matchNo: 3 }) : new Promise((resolve) => (release = resolve)));
    const result = await setup();
    const before = nextNoCallCount();

    expect(await save(result)).toBe(true);

    expect(result.current.nextMatchNo).toBeNull();
    expect(result.current.matchNoError).toBeNull();
    expect(nextNoCallCount()).toBe(before + 1);

    await act(async () => release(jsonRes({ matchNo: 4 })));
    expect(result.current.nextMatchNo).toBe(4);
  });

  test.each([
    { label: 'サーバーのエラー', respond: () => jsonRes({ error: '保存できません' }, 500), message: '保存できません' },
    {
      label: '通信エラー',
      respond: () => {
        throw new TypeError('Failed to fetch');
      },
      message: MATCH_DRAFT_MESSAGES.saveConnectionFailed,
    },
  ])('保存に失敗（$label）したら理由を返し，番号を取り直さず，ペアを残す', async ({ respond, message }) => {
    const result = await setup();
    server.on.commit.push(respond);
    const before = nextNoCallCount();

    expect(await save(result)).toBe(false);

    expect(result.current.error).toBe(message);
    expect(result.current.saving).toBe(false);
    expect(nextNoCallCount()).toBe(before);
    expect(result.current.nextMatchNo).toBe(3);
    expect(result.current.decidedPairs).toHaveLength(2);
  });

  test('対戦ペアが無ければ API を呼ばずに保存を断り，番号も取り直さない', async () => {
    const result = await setup(draftOf({ participantIds: [P1, P2] }));
    const before = nextNoCallCount();

    expect(await save(result)).toBe(false);

    expect(result.current.error).toBe(MATCH_DRAFT_MESSAGES.noPairs);
    expect(server.commits).toHaveLength(0);
    expect(nextNoCallCount()).toBe(before);
  });

  test('次の番号の取得に失敗したら matchNoError に fetchFailed を返し，番号は null（保存エラーとは別）', async () => {
    nextNo = () => jsonRes({ error: '失敗' }, 500);
    const result = await setup(DECIDED, { waitNextNo: false });

    await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));
    expect(result.current.nextMatchNo).toBeNull();
    expect(result.current.error).toBeNull();
  });

  test('保存後の取り直しに失敗したら matchNoError を返し，番号は null', async () => {
    nextNo = (i) => (i === 0 ? jsonRes({ matchNo: 3 }) : jsonRes({ error: '失敗' }, 500));
    const result = await setup();

    expect(await save(result)).toBe(true);

    await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));
    expect(result.current.nextMatchNo).toBeNull();
    expect(result.current.error).toBeNull();
  });
});

// 仕様（SPEC_01「下書きの共有」・対戦決定 9）: 画面は組み合わせを送らず，下書きの version と表示している日付だけを送る
describe('useMatchDecision の保存', () => {
  test('version と日付だけを送り，保存後はペアを空にして参加者を残す', async () => {
    const result = await setup();

    expect(await save(result)).toBe(true);

    expect(server.commits.map((c) => c.body)).toEqual([{ expectedVersion: 1, date: result.current.today }]);
    expect(result.current.decidedPairs).toEqual([]);
    expect([...result.current.selectedIds]).toEqual([P1, P2, P3, P4]);
  });

  test('まだサーバーに届いていない操作がある間は保存しない', async () => {
    const result = await setup();
    let release = () => {};
    server.on.put.push((respond) => new Promise((resolve) => (release = () => resolve(respond()))));

    act(() => result.current.toggleLock(0));
    expect(result.current.hasPending).toBe(true);
    expect(await save(result)).toBe(false);
    expect(server.commits).toHaveLength(0);

    await act(async () => release());
    await waitFor(() => expect(result.current.hasPending).toBe(false));
    expect(await save(result)).toBe(true);
  });
});

// Issue #207: 団体戦はペアと同時に保存する（保存はサーバーが下書きから行うため，下書きに入っていること）
describe('useMatchDecision の団体戦', () => {
  test('団体戦を作って保存すると，団体戦に入れたペアだけが団体戦を指した下書きを確定し，保存後は団体戦も消える', async () => {
    const result = await setup();

    await operate(result, (hook) => hook.createTeamGroup([1], '東京', '大阪'));
    const [group] = result.current.teamGroups;
    expect(await save(result)).toBe(true);

    const { draft } = server.commits[0];
    expect(draft.teamGroups).toEqual([{ id: group.id, team1Name: '東京', team2Name: '大阪' }]);
    expect(draft.pairs).toEqual([draftPair(P1, P2), draftPair(P3, P4, { teamGroupId: group.id })]);
    expect(result.current.teamGroups).toEqual([]);
  });

  test('左右を入れ替えたペアは入れ替えた向きで保存する（player1 がチーム A）', async () => {
    const result = await setup();

    await operate(result, (hook) => hook.createTeamGroup([0], '東京', '大阪'));
    await operate(result, (hook) => hook.swapPairSides(0));
    await save(result);

    expect(server.commits[0].draft.pairs[0]).toMatchObject({ p1: P2, p2: P1, teamGroupId: expect.any(String) });
  });

  test('最後の 1 組を外した団体戦は消え，保存に含めない', async () => {
    const result = await setup({
      ...DECIDED,
      pairs: [draftPair(P1, P2, { teamGroupId: G1.id }), draftPair(P3, P4)],
      teamGroups: [G1],
    });
    expect(result.current.teamGroups).toEqual([G1]);
    expect(result.current.decidedPairs.map((p) => p.teamGroupId)).toEqual([G1.id, undefined]);

    await operate(result, (hook) => hook.removePairFromTeamGroup(0));
    expect(result.current.teamGroups).toEqual([]);
    await save(result);

    expect(server.commits[0].draft).toMatchObject({ teamGroups: [], pairs: DECIDED.pairs });
  });
});

// 仕様（SPEC_01「下書きの共有」）: 選択中の選手・探索時間は端末ごとに持つ
describe('useMatchDecision の端末ごとの状態', () => {
  test('1 回目のクリックは送らず，2 回目で操作として送る（未対戦どうしならペアになる）', async () => {
    const result = await setup(draftOf({ participantIds: [P1, P2] }));

    act(() => result.current.selectSidebarPlayer(P1));
    expect(result.current.selection).toEqual({ source: 'sidebar', playerId: P1 });
    expect(server.puts).toHaveLength(0);

    await operate(result, (hook) => hook.selectSidebarPlayer(P2));
    expect(result.current.selection).toBeNull();
    expect(server.draft().pairs).toEqual([draftPair(P1, P2)]);
  });

  test('選んだ後に他の人の操作で前のペアが消えても，選んだ選手が入れ替わる', async () => {
    const result = await setup(draftOf({ participantIds: [P1, P2, P3, P4, P5], pairs: DECIDED.pairs }));

    act(() => result.current.selectPairPlayer(1, 'player1', P3));
    server.writeByOther({ ...server.draft(), pairs: [draftPair(P3, P4)] });
    // 取り直したときの状態（画面に戻った）
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(result.current.decidedPairs).toHaveLength(1));
    expect(result.current.selection).toMatchObject({ playerId: P3, pairIndex: 0 });

    await operate(result, (hook) => hook.selectSidebarPlayer(P5));
    expect(server.draft().pairs).toEqual([draftPair(P5, P4)]);
  });

  test('ドラッグした選手の ID があれば，添字の位置に別の選手がいてもその選手を動かす', async () => {
    const result = await setup();

    await operate(result, (hook) => hook.swapPlayers(0, 'player1', P4, P2));

    expect(server.draft().pairs).toEqual([draftPair(P1, P4), draftPair(P3, P2)]);
  });

  test('「対戦を決める」の結果は，固定したペアを残して下書きに入る', async () => {
    const result = await setup({ ...DECIDED, pairs: [draftPair(P1, P2, { locked: true })] });

    await operate(result, (hook) => hook.decideMatches());

    expect(server.draft().pairs[0]).toEqual(draftPair(P1, P2, { locked: true }));
    expect(new Set(server.draft().pairs[1] && [server.draft().pairs[1].p1, server.draft().pairs[1].p2])).toEqual(
      new Set([P3, P4]),
    );
    expect(server.draft().previousPairing).not.toBeNull();
  });

  test('探索時間は下書きに送らず sessionStorage に残す．選択肢に無い値は既定値に戻す', async () => {
    const other = SEARCH_TIME_OPTIONS.find((o) => o.value !== DEFAULT_SEARCH_TIME_LIMIT_MS)!.value;
    const result = await setup();
    act(() => result.current.setSearchTimeLimit(other));
    expect(result.current.searchTimeLimit).toBe(other);
    expect(server.puts).toHaveLength(0);

    expect((await setup()).current.searchTimeLimit).toBe(other);
    sessionStorage.setItem('matchSearchTimeLimit', '12345');
    expect((await setup()).current.searchTimeLimit).toBe(DEFAULT_SEARCH_TIME_LIMIT_MS);
  });
});

// 仕様（Issue #354）: 履歴を取り直してから計算する．自分の保存が履歴に入っていないと分かっているときは決めない
describe('useMatchDecision の決める直前の履歴の取り直し', () => {
  test.each([
    { label: '自分の保存が入っていない履歴（outdated）になったら決めない', outdated: true, pairs: 0 },
    { label: '最新の履歴なら決める', outdated: false, pairs: 1 },
  ])('待つ間に$label', async ({ outdated, pairs }) => {
    server = createMatchDraftServer({ players: [draftPlayer(1), draftPlayer(2)], draft: draftOf({ participantIds: [P1, P2] }) });
    let finishRefresh = () => {};
    const load = {
      ready: true,
      failed: false,
      retrying: false,
      onRetry: () => {},
      onRefreshBeforeDecide: () => new Promise<void>((resolve) => (finishRefresh = resolve)),
    };
    const { result, rerender } = renderHook(({ historyLoad }) => useMatchDecision([], [], historyLoad), {
      wrapper: MatchDraftTestProvider,
      initialProps: { historyLoad: { ...load, outdated: false } },
    });
    await waitFor(() => expect(result.current.selectedPlayers).toHaveLength(2));

    act(() => result.current.decideMatches());
    expect(result.current.deciding).toBe(true);
    rerender({ historyLoad: { ...load, outdated } });
    await act(async () => finishRefresh());

    expect(result.current.deciding).toBe(false);
    expect(result.current.decidedPairs).toHaveLength(pairs);
  });
});
