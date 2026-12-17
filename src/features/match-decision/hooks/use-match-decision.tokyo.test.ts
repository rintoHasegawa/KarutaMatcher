import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { LOCAL_TODAY_REFRESH_INTERVAL_MS } from '@/constants/date';
import { MATCH_DATE_MESSAGES } from '@/constants/messages';

import type { MatchPlayer } from '../utils/types';

import { SESSION_KEY } from './match-decision-session';
import { useMatchDecision } from './use-match-decision';

// 仕様（Issue #196）: 日本時間 0:00〜8:59 に対戦を決めて保存しても，その日（日本時間）の日付で記録され，
// 試合番号もその日の最大 +1（next-match-no API が返す番号）になる．
// 本ファイルは TZ=Asia/Tokyo 固定（vitest.config.ts の tz-tokyo プロジェクト）で実行される．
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
];
const allIds = new Set(players.map((p) => p.id));

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function seedDecidedPairs() {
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
}

/** 日付ごとの「その日の最大の試合番号」を持つ API のモック．next-match-no は最大 +1 を返す */
function mockApi(maxByDate: Record<string, number>) {
  (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
    const u = String(url);
    if (u.startsWith(NEXT_NO_PATH)) {
      const date = new URL(u, 'http://localhost').searchParams.get('date') ?? '';
      return Promise.resolve(okRes({ matchNo: (maxByDate[date] ?? 0) + 1 }));
    }
    if (u === SAVE_PATH) return Promise.resolve(okRes({}));
    return Promise.reject(new Error(`unexpected url: ${u}`));
  });
}

function savedBodies() {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls
    .filter(([url]) => String(url) === SAVE_PATH)
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

describe('useMatchDecision の日付（日本時間の境界）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  test.each([
    { label: '日本時間 0:00 直後', utc: '2026-12-15T15:00:01Z' },
    { label: '日本時間 8:59', utc: '2026-12-15T23:59:00Z' },
    { label: '日本時間 9:00', utc: '2026-12-16T00:00:00Z' },
  ])('$label に保存すると日本時間の 12/16 で記録され，試合番号は 12/16 の最大 +1', async ({ utc }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(utc));
    seedDecidedPairs();
    // 前日（UTC の日付）には別の試合番号があり，取り違えると番号がずれる
    mockApi({ '2026-12-15': 7, '2026-12-16': 2 });

    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));

    expect(result.current.today).toBe('2026-12-16');
    await waitFor(() => expect(result.current.nextMatchNo).toBe(3));

    let saved = false;
    await act(async () => {
      saved = await result.current.saveMatches();
    });

    expect(saved).toBe(true);
    const bodies = savedBodies();
    expect(bodies).toHaveLength(1);
    expect(bodies[0].date).toBe('2026-12-16');
    expect(bodies[0].matchNo).toBe(3);
  });

  test('日本時間 23:59 に保存するとその日（12/15）で記録される', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T14:59:00Z'));
    seedDecidedPairs();
    mockApi({ '2026-12-15': 7, '2026-12-16': 2 });

    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(8));

    await act(async () => {
      await result.current.saveMatches();
    });

    expect(savedBodies()[0]).toMatchObject({ date: '2026-12-15', matchNo: 8 });
  });
});

// 仕様（Issue #222）: 日をまたいで開いたままの画面から保存しても，表示の日付・番号と記録の日付・番号が
// 食い違わない．保存の瞬間に表示の日付と今の日付が違えば保存を中止し（API を呼ばない），
// MATCH_DATE_MESSAGES.changed を出して表示を新しい日付にする．もう一度保存すれば新しい日付・その日の最大 +1 で記録する
describe('useMatchDecision の保存（開いたまま日をまたいだとき）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  function nextNoDates() {
    return (fetch as ReturnType<typeof vi.fn>).mock.calls
      .map(([url]) => String(url))
      .filter((u) => u.startsWith(NEXT_NO_PATH))
      .map((u) => new URL(u, 'http://localhost').searchParams.get('date'));
  }

  test('23:59 に描画し，表示の更新より先に 0:01 に保存すると中止し，表示を新しい日付にする．再度保存すると新しい日付で記録する', async () => {
    // 時計だけを偽装する（取り直しのタイマーは発火させない＝表示の更新より先に保存する状況）
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T14:59:00Z')); // 日本時間 12/15 23:59
    seedDecidedPairs();
    mockApi({ '2026-12-15': 7, '2026-12-16': 2 });

    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    expect(result.current.today).toBe('2026-12-15');
    await waitFor(() => expect(result.current.nextMatchNo).toBe(8));

    vi.setSystemTime(new Date('2026-12-15T15:01:00Z')); // 日本時間 12/16 0:01

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveMatches();
    });

    // 保存は中止され，API（POST）は呼ばれない
    expect(saved).toBe(false);
    expect(savedBodies()).toHaveLength(0);
    expect(result.current.error).toBe(MATCH_DATE_MESSAGES.changed);
    expect(result.current.saving).toBe(false);
    // 決めた対戦は残っている（もう一度保存できる）
    expect(result.current.decidedPairs).toHaveLength(1);
    // 表示は新しい日付・その日の番号に更新される
    expect(result.current.today).toBe('2026-12-16');
    await waitFor(() => expect(result.current.nextMatchNo).toBe(3));
    expect(nextNoDates()).toContain('2026-12-16');

    let savedAgain: boolean | undefined;
    await act(async () => {
      savedAgain = await result.current.saveMatches();
    });

    expect(savedAgain).toBe(true);
    const bodies = savedBodies();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ date: '2026-12-16', matchNo: 3 });
  });

  test('日付が変わっていなければ（23:59 に描画・23:59:50 に保存）中止せずにその日で記録する', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T14:59:00Z'));
    seedDecidedPairs();
    mockApi({ '2026-12-15': 7, '2026-12-16': 2 });

    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await waitFor(() => expect(result.current.nextMatchNo).toBe(8));

    vi.setSystemTime(new Date('2026-12-15T14:59:50Z'));
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveMatches();
    });

    expect(saved).toBe(true);
    expect(result.current.error).toBeNull();
    expect(savedBodies()).toEqual([expect.objectContaining({ date: '2026-12-15', matchNo: 8 })]);
  });

  test('表示が自動で新しい日付に更新された後に保存すると，表示どおりの日付・番号で記録する', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T14:59:30Z')); // 日本時間 12/15 23:59:30
    seedDecidedPairs();
    mockApi({ '2026-12-15': 7, '2026-12-16': 2 });

    const { result } = renderHook(() => useMatchDecision(players, [], [], allIds));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.nextMatchNo).toBe(8);

    vi.setSystemTime(new Date('2026-12-15T15:00:30Z')); // 日本時間 12/16 0:00:30
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCAL_TODAY_REFRESH_INTERVAL_MS);
    });
    expect(result.current.today).toBe('2026-12-16');
    expect(result.current.nextMatchNo).toBe(3);

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveMatches();
    });

    expect(saved).toBe(true);
    expect(savedBodies()).toEqual([expect.objectContaining({ date: '2026-12-16', matchNo: 3 })]);
  });
});
