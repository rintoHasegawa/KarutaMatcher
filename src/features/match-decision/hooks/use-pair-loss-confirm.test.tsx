import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createMatchDraftServer, draftOf, draftPair, MatchDraftTestProvider, draftPlayer, pid } from '@/test-utils/match-draft';
import { emitDraftChange } from '@/test-utils/realtime';
import { localToday } from '@/utils/local-date';

import { useMatchDraft } from '../contexts/match-draft-context';
import type { DraftAction } from '../utils/draft-actions';

import { usePairLossConfirm } from './use-pair-loss-confirm';

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

/** 仕様: 1 組以上消えるときだけ確認し，キャンセルなら何も変えない．開いている間に下書きが変わると組数が追従する */
const [P1, P2, P3, P4] = [1, 2, 3, 4].map(pid);
const CLEAR: DraftAction = { type: 'clearParticipants' };
const BASE = draftOf({ participantIds: [P1, P2, P3, P4], pairs: [draftPair(P1, P2), draftPair(P3, P4)] });

let server: ReturnType<typeof createMatchDraftServer>;

async function setup(draft = BASE) {
  server = createMatchDraftServer({ players: [1, 2, 3, 4].map((n) => draftPlayer(n)), draft });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => server.handle(url, init)));
  const run = vi.fn();
  const { result } = renderHook(() => ({ ...usePairLossConfirm(run), draft: useMatchDraft() }), {
    wrapper: MatchDraftTestProvider,
  });
  await waitFor(() => expect(result.current.draft.state).not.toBeNull());
  return { run, result };
}

async function changeByOther(next: typeof BASE) {
  server.writeByOther(next);
  emitDraftChange(server.row.version);
}

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('usePairLossConfirm', () => {
  test('消えるペアが無ければ確認せずにすぐ送る', async () => {
    const { run, result } = await setup({ ...BASE, pairs: [] });
    act(() => result.current.request(CLEAR));
    expect(run.mock.calls).toEqual([[CLEAR]]);
    expect(result.current.confirm.open).toBe(false);
  });

  test('消えるペアがあれば組数を示して待ち，確定したら 1 回だけ送って閉じる', async () => {
    const { run, result } = await setup();
    act(() => result.current.request(CLEAR));
    expect(result.current.confirm).toMatchObject({ open: true, lostPairCount: 2 });
    expect(run).not.toHaveBeenCalled();

    act(() => result.current.confirm.onConfirm());
    expect(run.mock.calls).toEqual([[CLEAR]]);
    expect(result.current.confirm.open).toBe(false);
  });

  test('キャンセルしたら何も送らずに閉じる', async () => {
    const { run, result } = await setup();
    act(() => result.current.request(CLEAR));
    act(() => result.current.confirm.onCancel());
    expect(result.current.confirm.open).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(server.puts).toEqual([]);
  });

  test('開いている間に他の人がペアを変えると組数が追従し，0 組になっても開いたまま確定できる', async () => {
    const { run, result } = await setup();
    act(() => result.current.request(CLEAR));

    await changeByOther({ ...BASE, pairs: [draftPair(P3, P4)] });
    await waitFor(() => expect(result.current.confirm.lostPairCount).toBe(1));
    await changeByOther({ ...BASE, pairs: [] });
    await waitFor(() => expect(result.current.confirm.lostPairCount).toBe(0));

    expect(result.current.confirm.open).toBe(true);
    act(() => result.current.confirm.onConfirm());
    expect(run.mock.calls).toEqual([[CLEAR]]);
  });

  test('通信を待った後に古い request を呼んでも，その時点の下書きで判定する', async () => {
    const { run, result } = await setup({ ...BASE, pairs: [] });
    const staleRequest = result.current.request;
    await changeByOther(BASE);
    await waitFor(() => expect(result.current.draft.state?.decidedPairs).toHaveLength(2));

    act(() => staleRequest(CLEAR));
    expect(run).not.toHaveBeenCalled();
    expect(result.current.confirm).toMatchObject({ open: true, lostPairCount: 2 });
  });

  test('確認を開いたら（この端末の次の操作），保存した直後の表示を消す', async () => {
    const { result } = await setup();
    await act(async () => {
      await result.current.draft.commit(localToday());
    });
    await changeByOther(BASE);
    await waitFor(() => expect(result.current.draft.state?.decidedPairs).toHaveLength(2));
    expect(result.current.draft.lastCommit).not.toBeNull();

    act(() => result.current.request(CLEAR));
    expect(result.current.confirm.open).toBe(true);
    expect(result.current.draft.lastCommit).toBeNull();
  });
});
