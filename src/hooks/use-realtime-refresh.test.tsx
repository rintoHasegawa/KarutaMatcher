import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { REALTIME_REFRESH_DEBOUNCE_MS, type RealtimeTable } from '@/constants/realtime';
import type { DbChangeListener } from '@/contexts/realtime-context';

// RealtimeProvider を通さず，DB の変更の通知を手元から流せるようにする
const listeners = new Set<DbChangeListener>();
let providerPresent = true;
const subscribeDbChanges = vi.fn((listener: DbChangeListener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
});

vi.mock('@/contexts/realtime-context', () => ({
  useRealtime: () =>
    providerPresent
      ? {
          status: 'connected',
          members: [],
          updatePresence: () => {},
          subscribeDbChanges,
          selfUserId: 'me',
        }
      : null,
}));

import { useRealtimeRefresh } from './use-realtime-refresh';

function emit(table: RealtimeTable | null) {
  act(() => {
    for (const l of [...listeners]) l(table);
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  listeners.clear();
  subscribeDbChanges.mockClear();
  providerPresent = true;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useRealtimeRefresh', () => {
  test('デバウンスは 300ms', () => {
    expect(REALTIME_REFRESH_DEBOUNCE_MS).toBe(300);
  });

  test('見ているテーブルが変わると 300ms 待ってから 1 回取り直す', () => {
    const onRefresh = vi.fn();
    renderHook(() => useRealtimeRefresh(['players'], onRefresh));

    emit('players');
    advance(REALTIME_REFRESH_DEBOUNCE_MS - 1);
    expect(onRefresh).not.toHaveBeenCalled();
    advance(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  test('300ms 以内に続けて届いた通知（別テーブルを含む）は 1 回にまとめる', () => {
    const onRefresh = vi.fn();
    renderHook(() => useRealtimeRefresh(['players', 'grade_options'], onRefresh));

    emit('players');
    advance(200);
    emit('grade_options');
    advance(200);
    emit('players');
    advance(REALTIME_REFRESH_DEBOUNCE_MS);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  test('間が 300ms 以上空いた通知はそれぞれ取り直す', () => {
    const onRefresh = vi.fn();
    renderHook(() => useRealtimeRefresh(['players'], onRefresh));

    emit('players');
    advance(REALTIME_REFRESH_DEBOUNCE_MS);
    emit('players');
    advance(REALTIME_REFRESH_DEBOUNCE_MS);
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });

  test('見ていないテーブルの通知は無視する', () => {
    const onRefresh = vi.fn();
    renderHook(() => useRealtimeRefresh(['players'], onRefresh));

    emit('matches');
    emit('memberships');
    advance(REALTIME_REFRESH_DEBOUNCE_MS * 3);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  test('参加・再接続（null）では見ているテーブルに関わらず必ず取り直す', () => {
    const onRefresh = vi.fn();
    renderHook(() => useRealtimeRefresh(['players'], onRefresh));

    emit(null);
    advance(REALTIME_REFRESH_DEBOUNCE_MS);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  test('アンマウントすると待機中のタイマーも止まり，以後の通知でも呼ばれない', () => {
    const onRefresh = vi.fn();
    const { unmount } = renderHook(() => useRealtimeRefresh(['players'], onRefresh));

    emit('players');
    unmount();
    advance(REALTIME_REFRESH_DEBOUNCE_MS * 2);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  test('呼ぶのは最新の onRefresh（再レンダリングで差し替えた関数）', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ fn }) => useRealtimeRefresh(['players'], fn), {
      initialProps: { fn: first },
    });
    rerender({ fn: second });

    emit('players');
    advance(REALTIME_REFRESH_DEBOUNCE_MS);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  test('中身が同じ配列を毎回新しく渡しても購読し直さない', () => {
    const onRefresh = vi.fn();
    const { rerender } = renderHook(() => useRealtimeRefresh(['players', 'matches'], onRefresh));
    rerender();
    rerender();
    expect(subscribeDbChanges).toHaveBeenCalledTimes(1);
  });

  test('RealtimeProvider の外では何もしない（例外にもならない）', () => {
    providerPresent = false;
    const onRefresh = vi.fn();
    renderHook(() => useRealtimeRefresh(['players'], onRefresh));

    emit('players');
    advance(REALTIME_REFRESH_DEBOUNCE_MS);
    expect(subscribeDbChanges).not.toHaveBeenCalled();
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
