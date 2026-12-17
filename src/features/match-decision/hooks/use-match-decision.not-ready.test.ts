import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DATE_MESSAGES } from '@/constants/messages';

import type { MatchPlayer } from '../utils/types';

import { SESSION_KEY } from './match-decision-session';
import { useMatchDecision } from './use-match-decision';

// 仕様（Issue #224）: 「今日」が未確定（null．サーバー描画・ハイドレーション中）の間は，日付・試合番号を出さず，
// 次の試合番号の API も呼ばない．その間に保存しようとしても保存しない（MATCH_DATE_MESSAGES.notReady）．
// renderHook（createRoot）では初回から日付が確定するため，未確定の状態は useLocalToday のモックで作る
const localTodayMock = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('@/hooks/use-local-today', () => ({
  useLocalToday: () => localTodayMock.value,
}));

vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
];
const allIds = new Set(players.map((p) => p.id));

describe('useMatchDecision（今日が未確定のとき）', () => {
  beforeEach(() => {
    localTodayMock.value = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: true, json: async () => ({ matchNo: 1 }) } as Response)),
    );
    sessionStorage.clear();
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        pairs: [{ player1Id: 'p1', player2Id: 'p2', note: '' }],
        lockedIndices: [],
        restPlayerId: null,
        restLocked: false,
        referencePeriod: { type: 'all' },
        searchTimeLimit: 3000,
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  test('日付・試合番号は未確定（null）で，次の試合番号の API を呼ばない', async () => {
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.today).toBeNull();
    expect(result.current.nextMatchNo).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  test('保存しようとしても API を呼ばず，notReady を出して false を返す', async () => {
    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveMatches();
    });

    expect(saved).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(result.current.error).toBe(MATCH_DATE_MESSAGES.notReady);
    expect(result.current.saving).toBe(false);
    expect(result.current.decidedPairs).toHaveLength(1);
  });
});
