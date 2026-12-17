import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { LOCAL_TODAY_REFRESH_INTERVAL_MS } from '@/constants/date';

import { useLocalToday } from './use-local-today';

// 仕様（Issue #222）: 開いたまま日をまたいでも表示が前日のまま残らないよう，「今日」を一定間隔
// （LOCAL_TODAY_REFRESH_INTERVAL_MS）と画面に戻ったとき（visibilitychange）に取り直す．
// 本ファイルは TZ=Asia/Tokyo 固定（vitest.tz-tokyo.config.ts）で実行される．
const JST_1215_235930 = new Date('2026-12-15T14:59:30Z');
const JST_1216_000030 = new Date('2026-12-15T15:00:30Z');

describe('useLocalToday（日本時間の日付の変わり目）', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test('描画時の日本時間の日付を返す（UTC では前日の 23:59 台）', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T15:00:01Z'));

    const { result } = renderHook(() => useLocalToday());

    expect(result.current).toBe('2026-12-16');
  });

  test('23:59:30 に描画し，時計が 0:00:30 になった後，取り直しの間隔が経つと新しい日付になる', () => {
    vi.useFakeTimers();
    vi.setSystemTime(JST_1215_235930);
    const { result } = renderHook(() => useLocalToday());
    expect(result.current).toBe('2026-12-15');

    // 時計だけ進める（タイマーは発火しない）．間隔が経つまでは取り直さない
    vi.setSystemTime(JST_1216_000030);
    act(() => {
      vi.advanceTimersByTime(LOCAL_TODAY_REFRESH_INTERVAL_MS - 1);
    });
    expect(result.current).toBe('2026-12-15');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe('2026-12-16');
  });

  test('取り直しの間隔は 1 分', () => {
    expect(LOCAL_TODAY_REFRESH_INTERVAL_MS).toBe(60_000);
  });

  test('間隔が経たなくても，画面に戻ったとき（visibilitychange）に新しい日付になる', () => {
    vi.useFakeTimers();
    vi.setSystemTime(JST_1215_235930);
    const { result } = renderHook(() => useLocalToday());
    expect(result.current).toBe('2026-12-15');

    vi.setSystemTime(JST_1216_000030);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(result.current).toBe('2026-12-16');
  });

  test('日付が変わらなければ同じ値のまま', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T03:00:00Z'));
    const { result } = renderHook(() => useLocalToday());

    act(() => {
      vi.advanceTimersByTime(LOCAL_TODAY_REFRESH_INTERVAL_MS * 3);
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(result.current).toBe('2026-12-16');
  });

  test('アンマウント後はタイマーと visibilitychange のリスナーが残らない', () => {
    vi.useFakeTimers();
    vi.setSystemTime(JST_1215_235930);
    const addSpy = vi.spyOn(document, 'addEventListener');
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const timersBefore = vi.getTimerCount();

    const { unmount } = renderHook(() => useLocalToday());
    expect(vi.getTimerCount()).toBeGreaterThan(timersBefore);
    const added = addSpy.mock.calls.filter(([type]) => type === 'visibilitychange');
    expect(added.length).toBeGreaterThan(0);

    unmount();

    expect(vi.getTimerCount()).toBe(timersBefore);
    const removed = removeSpy.mock.calls.filter(([type]) => type === 'visibilitychange');
    for (const [, handler] of added) {
      expect(removed.some(([, h]) => h === handler)).toBe(true);
    }
    // アンマウント後に日付が変わってもエラーにならない（更新先が残っていない）
    vi.setSystemTime(JST_1216_000030);
    expect(() => {
      vi.advanceTimersByTime(LOCAL_TODAY_REFRESH_INTERVAL_MS);
      document.dispatchEvent(new Event('visibilitychange'));
    }).not.toThrow();
  });
});
