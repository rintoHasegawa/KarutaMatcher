import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DECISION_REFRESH_TIMEOUT_MS, MATCH_DRAFT_REQUEST_TIMEOUT_MS } from '@/constants/match-draft';
import { emitDbChange } from '@/test-utils/realtime';

import { useDecisionHistory } from './use-decision-history';

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

/** 仕様: 対戦と休みの両方を取れたときだけ差し替える．失敗は警告にし，前回の履歴があれば残す．重なれば後から始めたほうを使う */
type Call = { path: string; init?: RequestInit; respond: (body: unknown, status?: number) => void; fail: () => void };
let calls: Call[];

/** n 回目（0 始まり）の取得の，対戦・休みそれぞれの通信 */
function round(n: number) {
  const of = (path: string) => calls.filter((c) => c.path === path)[n];
  return { matches: of('/api/matches'), rests: of('/api/match-rests') };
}

const match = (id: string) => [{ id }];
async function succeed(n: number, id: string) {
  await act(async () => {
    round(n).matches.respond(match(id));
    round(n).rests.respond(match(`rest-${id}`));
  });
}
async function failRound(n: number) {
  await act(async () => {
    round(n).matches.respond({ error: 'x' }, 500);
    round(n).rests.respond([]);
  });
}

const setup = (enabled = true) => renderHook(({ on }) => useDecisionHistory(on), { initialProps: { on: enabled } });
type Result = ReturnType<typeof setup>['result'];
const ids = (result: Result) => [result.current.history, result.current.restHistory].map((l) => l.map((r) => (r as { id: string }).id));

beforeEach(() => {
  calls = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (path: string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          calls.push({
            path,
            init,
            respond: (body, status = 200) => resolve(new Response(JSON.stringify(body), { status })),
            fail: () => reject(new TypeError('Failed to fetch')),
          });
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
        }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('最初の取得', () => {
  test('両方取れるまで読み込み中で，取れたら履歴を返す', async () => {
    const { result } = setup();
    await act(async () => round(0).matches.respond(match('a')));
    expect(result.current).toMatchObject({ loading: true, history: [], historyLoad: { ready: false, failed: false } });

    await act(async () => round(0).rests.respond(match('rest-a')));
    expect(result.current).toMatchObject({ loading: false, historyLoad: { ready: true, failed: false } });
    expect(ids(result)).toEqual([['a'], ['rest-a']]);
  });

  test.each([
    ['対戦', 'matches', 'rests'],
    ['休み', 'rests', 'matches'],
  ] as const)('%sだけ失敗しても失敗とし，取れたほうも使わない', async (_label, failed, ok) => {
    const { result } = setup();
    await act(async () => {
      round(0)[ok].respond(match('a'));
      round(0)[failed].respond({ error: 'x' }, 500);
    });
    expect(result.current).toMatchObject({ loading: false, historyLoad: { ready: false, failed: true } });
    expect(ids(result)).toEqual([[], []]);
  });

  test('通信エラーも失敗とし，「再試行」で取れたら警告を消す', async () => {
    const { result } = setup();
    await act(async () => {
      round(0).matches.fail();
      round(0).rests.fail();
    });
    expect(result.current.historyLoad).toMatchObject({ ready: false, failed: true, retrying: false });

    act(() => result.current.historyLoad.onRetry());
    expect(result.current.historyLoad).toMatchObject({ failed: true, retrying: true });
    await succeed(1, 'b');
    expect(result.current.historyLoad).toMatchObject({ ready: true, failed: false, retrying: false });
    expect(ids(result)).toEqual([['b'], ['rest-b']]);
  });

  test('再試行も失敗したら，もう一度押せる状態に戻る', async () => {
    const { result } = setup();
    await failRound(0);
    act(() => result.current.historyLoad.onRetry());
    await failRound(1);
    expect(result.current.historyLoad).toMatchObject({ ready: false, failed: true, retrying: false });
  });

  test('応答が無いまま時間切れになったら失敗とする', async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    const { result } = setup();
    expect(timeout).toHaveBeenCalledWith(MATCH_DRAFT_REQUEST_TIMEOUT_MS);
    expect(result.current.loading).toBe(true);

    await act(async () => controller.abort(new DOMException('timeout', 'TimeoutError')));
    expect(result.current).toMatchObject({ loading: false, historyLoad: { ready: false, failed: true } });
  });

  test('enabled でない間は取得せず，通知が来ても取り直さない', async () => {
    setup(false);
    emitDbChange('matches');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(calls).toEqual([]);
  });
});

describe('他の人の保存の通知での取り直し', () => {
  /** 通知を流し，n 回目の取得が始まるまで待つ */
  async function notify(n: number, table: 'matches' | 'match_rests' = 'matches') {
    emitDbChange(table);
    await waitFor(() => expect(round(n).rests).toBeDefined());
  }

  test.each(['matches', 'match_rests'] as const)('%s の変更で取り直し，その間も前回の履歴を使う', async (table) => {
    const { result } = setup();
    await succeed(0, 'a');
    await notify(1, table);
    expect(result.current.loading).toBe(false);
    expect(ids(result)).toEqual([['a'], ['rest-a']]);
    await succeed(1, 'b');
    expect(ids(result)).toEqual([['b'], ['rest-b']]);
  });

  test('片方だけ失敗したら，両方とも前回の履歴を残して失敗だけ伝える', async () => {
    const { result } = setup();
    await succeed(0, 'a');
    await notify(1);
    await act(async () => {
      round(1).matches.respond(match('b'));
      round(1).rests.respond({ error: 'x' }, 500);
    });
    expect(ids(result)).toEqual([['a'], ['rest-a']]);
    expect(result.current).toMatchObject({ loading: false, historyLoad: { ready: true, failed: true } });
  });

  test('先に始めた取得の応答が後から届いても，新しい履歴を古い内容に戻さない', async () => {
    const { result } = setup();
    await notify(1);
    await succeed(1, 'new');
    expect(ids(result)).toEqual([['new'], ['rest-new']]);
    await succeed(0, 'old');
    expect(ids(result)).toEqual([['new'], ['rest-new']]);
  });

  test('先に始めた取得が後から失敗しても，警告を出さない', async () => {
    const { result } = setup();
    await notify(1);
    await succeed(1, 'new');
    await failRound(0);
    expect(result.current.historyLoad).toMatchObject({ ready: true, failed: false });
  });

  test('先に始めた取得が先に終わっても使わず，後から始めたほうを待つ', async () => {
    const { result } = setup();
    await notify(1);
    await succeed(0, 'old');
    expect(result.current.loading).toBe(true);
    await succeed(1, 'new');
    expect(ids(result)).toEqual([['new'], ['rest-new']]);
  });
});

/** 仕様: 自分の保存の後は通知を待たずに取り直し，成功するまで古い履歴（outdated）として扱う（Issue #339） */
describe('自分の保存の後の取り直し（historyRevision）', () => {
  /** 保存していない状態で描画する．save(n) で n 回目の保存を伝える */
  function setupRevision() {
    const { result, rerender } = renderHook(({ revision }) => useDecisionHistory(true, revision), {
      initialProps: { revision: 0 },
    });
    return { result, save: (revision: number) => rerender({ revision }) };
  }

  /** 最初の取得まで済ませる */
  async function setupLoaded() {
    const hook = setupRevision();
    await succeed(0, 'a');
    expect(hook.result.current.historyLoad).toMatchObject({ ready: true, failed: false, outdated: false });
    return hook;
  }

  test('通知が無くても取り直し，終わるまで古い履歴とする．その間も画面は読み込み中に戻さない', async () => {
    const { result, save } = await setupLoaded();
    save(1);
    expect(calls).toHaveLength(4);
    expect(result.current).toMatchObject({ loading: false, historyLoad: { ready: true, failed: false, outdated: true } });
    expect(ids(result)).toEqual([['a'], ['rest-a']]);

    await act(async () => round(1).matches.respond(match('b')));
    expect(result.current.historyLoad.outdated).toBe(true);
    await act(async () => round(1).rests.respond(match('rest-b')));
    expect(result.current.historyLoad).toMatchObject({ failed: false, outdated: false });
    expect(ids(result)).toEqual([['b'], ['rest-b']]);
  });

  test.each([
    ['成功', () => succeed(1, 'before-save')],
    ['失敗', () => failRound(1)],
  ])('保存の前に始めた取得が後から%sしても，古い履歴のままで警告も出さない', async (_label, finish) => {
    const { result, save } = await setupLoaded();
    emitDbChange('matches');
    await waitFor(() => expect(round(1).rests).toBeDefined());
    save(1);

    await finish();
    expect(result.current.historyLoad).toMatchObject({ failed: false, outdated: true });
    expect(ids(result)).toEqual([['a'], ['rest-a']]);

    await succeed(2, 'after-save');
    expect(result.current.historyLoad).toMatchObject({ failed: false, outdated: false });
    expect(ids(result)).toEqual([['after-save'], ['rest-after-save']]);
  });

  test('続けて保存したら，最後の保存の後に始めた取得が終わるまで古い履歴とする', async () => {
    const { result, save } = await setupLoaded();
    save(1);
    save(2);
    await succeed(1, 'first');
    expect(result.current.historyLoad.outdated).toBe(true);
    await succeed(2, 'second');
    expect(result.current.historyLoad.outdated).toBe(false);
    expect(ids(result)).toEqual([['second'], ['rest-second']]);
  });

  test('取り直しに失敗したら警告し，再試行が成功するまで古い履歴とする', async () => {
    const { result, save } = await setupLoaded();
    save(1);
    await failRound(1);
    expect(result.current.historyLoad).toMatchObject({ ready: true, failed: true, outdated: true, retrying: false });

    act(() => result.current.historyLoad.onRetry());
    expect(result.current.historyLoad).toMatchObject({ outdated: true, retrying: true });
    await failRound(2);
    expect(result.current.historyLoad).toMatchObject({ failed: true, outdated: true, retrying: false });

    act(() => result.current.historyLoad.onRetry());
    await succeed(3, 'b');
    expect(result.current.historyLoad).toMatchObject({ failed: false, outdated: false, retrying: false });
    expect(ids(result)).toEqual([['b'], ['rest-b']]);
  });

  test('保存後の取り直しが済んでいれば，他の人の保存の反映に失敗しても古い履歴とはしない', async () => {
    const { result, save } = await setupLoaded();
    save(1);
    await succeed(1, 'b');
    emitDbChange('matches');
    await waitFor(() => expect(round(2).rests).toBeDefined());
    await failRound(2);
    expect(result.current.historyLoad).toMatchObject({ ready: true, failed: true, outdated: false });
  });

  test('1 度も取得できていないまま保存しても，読み込み中に戻さず警告を残し，取れたら使う', async () => {
    const { result, save } = setupRevision();
    await failRound(0);
    save(1);
    expect(result.current).toMatchObject({ loading: false, historyLoad: { ready: false, failed: true } });
    await succeed(1, 'b');
    expect(result.current.historyLoad).toMatchObject({ ready: true, failed: false, outdated: false });
  });
});

/** 仕様: 「対戦を決める」を押すたびに取り直し，最長 5 秒待つ．失敗・時間切れは前回の履歴を残して警告する（Issue #354） */
describe('組み合わせを計算する直前の取り直し（onRefreshBeforeDecide）', () => {
  let timeouts: { ms: number; controller: AbortController }[];

  beforeEach(() => {
    timeouts = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController();
      timeouts.push({ ms, controller });
      return controller.signal;
    });
  });

  /** 「対戦を決める」の時間切れ（5 秒）だけを起こす．ほかの取得（15 秒）はまだ待っている */
  async function expireDecision() {
    const own = timeouts.filter(({ ms }) => ms === MATCH_DECISION_REFRESH_TIMEOUT_MS);
    expect(own).toHaveLength(1);
    await act(async () => own[0].controller.abort(new DOMException('timeout', 'TimeoutError')));
    // 待つのをやめた取得は，通信も打ち切る
    expect(round(1).matches.init?.signal?.aborted).toBe(true);
  }

  /** 最初の取得（履歴 a）を済ませ，取り直しを始める（2 回目の取得＝round(1)） */
  async function startRefresh() {
    const { result, rerender } = renderHook(({ revision }) => useDecisionHistory(true, revision), {
      initialProps: { revision: 0 },
    });
    await succeed(0, 'a');
    const onSettled = vi.fn();
    act(() => void result.current.historyLoad.onRefreshBeforeDecide?.().then(onSettled));
    expect(round(1).rests).toBeDefined();
    expect(onSettled).not.toHaveBeenCalled();
    return { result, onSettled, save: (revision: number) => rerender({ revision }) };
  }

  /** 他の人の保存の通知で，後から始まった取得（round(2)）に追い越させる */
  async function overtake() {
    emitDbChange('matches');
    await waitFor(() => expect(round(2).rests).toBeDefined());
  }

  test('待つ時間は 5 秒', () => {
    expect(MATCH_DECISION_REFRESH_TIMEOUT_MS).toBe(5_000);
  });

  test('対戦・休みの両方を取れたら終わり，新しい履歴になる．その後に時間が過ぎても警告しない', async () => {
    const { result, onSettled } = await startRefresh();
    await act(async () => round(1).matches.respond(match('b')));
    expect(onSettled).not.toHaveBeenCalled();
    await act(async () => round(1).rests.respond(match('rest-b')));
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(ids(result)).toEqual([['b'], ['rest-b']]);

    await expireDecision();
    expect(result.current.historyLoad).toMatchObject({ ready: true, failed: false, outdated: false });
  });

  test.each([
    ['失敗', () => failRound(1)],
    ['時間切れ', expireDecision],
  ])('%sでも終わり，前回の履歴を残して失敗を伝える', async (_label, finish) => {
    const { result, onSettled } = await startRefresh();
    await finish();
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(ids(result)).toEqual([['a'], ['rest-a']]);
    expect(result.current.historyLoad).toMatchObject({ ready: true, failed: true, outdated: false });
  });

  test.each([
    ['成功', () => succeed(1, 'old')],
    ['失敗', () => failRound(1)],
  ])('後から始まった取得に追い越されたら，自分の取得が%sしても使わず，そちらが終わるまで待つ', async (_label, finishOwn) => {
    const { result, onSettled } = await startRefresh();
    await overtake();
    await finishOwn();
    expect(onSettled).not.toHaveBeenCalled();
    expect(ids(result)).toEqual([['a'], ['rest-a']]);
    expect(result.current.historyLoad.failed).toBe(false);

    await succeed(2, 'new');
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(ids(result)).toEqual([['new'], ['rest-new']]);
  });

  test('追い越した取得の応答が無くても 5 秒で終わり，失敗を伝える．後から届いたら新しい履歴にして警告を消す', async () => {
    const { result, onSettled } = await startRefresh();
    await overtake();
    await expireDecision();
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(ids(result)).toEqual([['a'], ['rest-a']]);
    expect(result.current.historyLoad).toMatchObject({ ready: true, failed: true });

    await succeed(2, 'late');
    expect(result.current.historyLoad.failed).toBe(false);
    expect(ids(result)).toEqual([['late'], ['rest-late']]);
  });

  test('待つ間に自分の保存で古くなり，その取り直しに失敗したら，古い履歴のまま終わる', async () => {
    const { result, onSettled, save } = await startRefresh();
    save(1);
    await succeed(1, 'before-save');
    expect(onSettled).not.toHaveBeenCalled();
    await failRound(2);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(result.current.historyLoad).toMatchObject({ failed: true, outdated: true });
    expect(ids(result)).toEqual([['a'], ['rest-a']]);
  });

  test('待つ間に自分の保存で古くなり，その取り直しの前に時間切れになったら，古い履歴のまま終わり，まだ警告しない', async () => {
    const { result, onSettled, save } = await startRefresh();
    save(1);
    await expireDecision();
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(result.current.historyLoad).toMatchObject({ failed: false, outdated: true });
  });
});
