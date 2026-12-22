import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DATE_MESSAGES } from '@/constants/messages';
import {
  createMatchDraftServer,
  draftOf,
  draftPair,
  draftPlayer,
  jsonRes,
  MatchDraftTestProvider,
  pid,
} from '@/test-utils/match-draft';
import { localToday } from '@/utils/local-date';

import { useMatchDecision } from './use-match-decision';

// 仕様（Issue #224）: 「今日」が未確定（null．サーバー描画・ハイドレーション中）の間は，日付・試合番号を出さず，
// 次の試合番号の API も呼ばない．その間に保存しようとしても保存しない（MATCH_DATE_MESSAGES.notReady）．
// 下書きの共有（Issue #257）の後は，日付が決まるまで下書きも表示しない（どの日の下書きとして扱うかが決まらない）．
// renderHook（createRoot）では初回から日付が確定するため，未確定の状態は useLocalToday のモックで作る
const localTodayMock = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('@/hooks/use-local-today', () => ({
  useLocalToday: () => localTodayMock.value,
}));

describe('useMatchDecision（今日が未確定のとき）', () => {
  let server: ReturnType<typeof createMatchDraftServer>;
  const nextNoCalls = () =>
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith('/api/matches/next-match-no'));

  beforeEach(() => {
    localTodayMock.value = null;
    server = createMatchDraftServer({
      players: [draftPlayer(1), draftPlayer(2)],
      draft: draftOf({ participantIds: [pid(1), pid(2)], pairs: [draftPair(pid(1), pid(2))] }),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => server.handle(url, init) ?? jsonRes({ matchNo: 1 })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('日付・試合番号は未確定（null）で，番号の API も書き込みもせず，日付が決まると下書きが表示される', async () => {
    const { result, rerender } = renderHook(() => useMatchDecision([], []), { wrapper: MatchDraftTestProvider });
    await waitFor(() => expect(server.gets).toBe(1));
    await act(async () => {
      result.current.clearAllPairs();
    });

    expect(result.current.today).toBeNull();
    expect(result.current.nextMatchNo).toBeNull();
    expect(nextNoCalls()).toHaveLength(0);
    expect(server.puts).toHaveLength(0);

    localTodayMock.value = localToday();
    // 描画し直しは「今日」を読むフックのある Provider から起こす
    rerender();
    await waitFor(() => expect(result.current.decidedPairs).toHaveLength(1));
    expect(result.current.today).toBe(localTodayMock.value);
  });

  test('保存しようとしても API を呼ばず，notReady を出して false を返す', async () => {
    const { result } = renderHook(() => useMatchDecision([], []), { wrapper: MatchDraftTestProvider });
    await waitFor(() => expect(server.gets).toBe(1));

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveMatches();
    });

    expect(saved).toBe(false);
    expect(server.commits).toHaveLength(0);
    expect(result.current.error).toBe(MATCH_DATE_MESSAGES.notReady);
    expect(result.current.saving).toBe(false);
  });
});
