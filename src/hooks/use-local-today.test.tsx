import { act, renderHook } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { localToday } from '@/utils/local-date';

import { recheckLocalToday, useLocalToday } from './use-local-today';

// 仕様（Issue #224）: 「今日」はブラウザでだけ決める．サーバー描画（SSR）とハイドレーション時は
// 未確定（null）で，日付を描画しない（サーバー（UTC）の日付とブラウザの日付が食い違わない）
function TodayProbe() {
  const today = useLocalToday();
  return <span data-testid="today">{today ?? '未確定'}</span>;
}

describe('useLocalToday（サーバー描画・ハイドレーション）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  test('サーバー描画では null（日付を描画しない）', () => {
    const html = renderToString(<TodayProbe />);

    expect(html).toContain('未確定');
    expect(html).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  test('サーバー描画の HTML をハイドレーションしても不一致にならず，その後ブラウザの今日になる', async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<TodayProbe />);
    document.body.appendChild(container);
    const onRecoverableError = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const root = await act(async () =>
      hydrateRoot(container, <TodayProbe />, { onRecoverableError }),
    );

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(container.textContent).toBe(localToday());

    act(() => root.unmount());
  });
});

// 仕様（Issue #238）: 保存の確認ダイアログを開く等，一定間隔の取り直しを待たずに最新の日付を出したい操作の
// 直前に recheckLocalToday() を呼ぶと，useLocalToday を使うコンポーネントが今すぐ日付を取り直す
describe('recheckLocalToday', () => {
  // どのタイムゾーンでも同じ日の昼（日付の変わり目から遠い時刻）にする
  const DAY1_NOON = new Date(2026, 11, 15, 12, 0, 0);
  const DAY2_NOON = new Date(2026, 11, 16, 12, 0, 0);

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test('時計だけ翌日にして呼ぶと，取り直しの間隔を待たずに新しい日付で再描画される', () => {
    vi.useFakeTimers();
    vi.setSystemTime(DAY1_NOON);
    const { result } = renderHook(() => useLocalToday());
    expect(result.current).toBe('2026-12-15');

    // 時計だけ進める（タイマーは発火しない）．呼ぶまでは前の日付のまま
    vi.setSystemTime(DAY2_NOON);
    expect(result.current).toBe('2026-12-15');

    act(() => {
      recheckLocalToday();
    });

    expect(result.current).toBe('2026-12-16');
  });

  test('購読している全てのコンポーネントが新しい日付になる', () => {
    vi.useFakeTimers();
    vi.setSystemTime(DAY1_NOON);
    const a = renderHook(() => useLocalToday());
    const b = renderHook(() => useLocalToday());

    vi.setSystemTime(DAY2_NOON);
    act(() => {
      recheckLocalToday();
    });

    expect(a.result.current).toBe('2026-12-16');
    expect(b.result.current).toBe('2026-12-16');
  });

  test('日付が変わっていなければ再描画しない', () => {
    vi.useFakeTimers();
    vi.setSystemTime(DAY1_NOON);
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useLocalToday();
    });
    const rendersBefore = renders;

    act(() => {
      recheckLocalToday();
    });

    expect(result.current).toBe('2026-12-15');
    expect(renders).toBe(rendersBefore);
  });

  test('購読が無いときに呼んでもエラーにならない', () => {
    expect(() => recheckLocalToday()).not.toThrow();
  });

  test('アンマウントしたコンポーネントには通知しない（呼んでもエラー・警告にならない）', () => {
    vi.useFakeTimers();
    vi.setSystemTime(DAY1_NOON);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let renders = 0;
    const { unmount } = renderHook(() => {
      renders += 1;
      return useLocalToday();
    });
    unmount();
    const rendersAfterUnmount = renders;

    vi.setSystemTime(DAY2_NOON);
    expect(() => {
      act(() => {
        recheckLocalToday();
      });
    }).not.toThrow();

    expect(renders).toBe(rendersAfterUnmount);
    expect(consoleError).not.toHaveBeenCalled();
  });

  test('アンマウントした後も，残っている他のコンポーネントには通知する', () => {
    vi.useFakeTimers();
    vi.setSystemTime(DAY1_NOON);
    const gone = renderHook(() => useLocalToday());
    const kept = renderHook(() => useLocalToday());
    gone.unmount();

    vi.setSystemTime(DAY2_NOON);
    act(() => {
      recheckLocalToday();
    });

    expect(kept.result.current).toBe('2026-12-16');
  });
});
