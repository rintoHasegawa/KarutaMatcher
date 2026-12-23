import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DRAFT_REQUEST_TIMEOUT_MS } from '@/constants/match-draft';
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
