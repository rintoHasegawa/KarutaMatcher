import { act, renderHook } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { useSubmitGuard } from './use-submit-guard';

/**
 * 仕様（SPEC_01「フォーム送信の二重送信防止」）:
 * - 送信中フラグは state に加えて ref（同期フラグ）でも持ち，同一ティックの連打も弾く
 * - 失敗時は解除し，再送信できる状態に戻す
 */
describe('useSubmitGuard', () => {
  test('初期状態では送信中ではない', () => {
    const { result } = renderHook(() => useSubmitGuard());

    expect(result.current.submitting).toBe(false);
  });

  test('beginSubmit は 1 回目は true を返し，送信中状態になる', () => {
    const { result } = renderHook(() => useSubmitGuard());

    let started: boolean;
    act(() => {
      started = result.current.beginSubmit();
    });

    expect(started!).toBe(true);
    expect(result.current.submitting).toBe(true);
  });

  test('再レンダリングを挟まない同一ティックの 2 回目は false を返す', () => {
    const { result } = renderHook(() => useSubmitGuard());

    let first: boolean;
    let second: boolean;
    act(() => {
      first = result.current.beginSubmit();
      second = result.current.beginSubmit();
    });

    expect(first!).toBe(true);
    expect(second!).toBe(false);
  });

  test('再レンダリング後（送信中のまま）の再呼び出しも false を返す', () => {
    const { result } = renderHook(() => useSubmitGuard());

    act(() => {
      result.current.beginSubmit();
    });

    let again: boolean;
    act(() => {
      again = result.current.beginSubmit();
    });

    expect(again!).toBe(false);
    expect(result.current.submitting).toBe(true);
  });

  test('同一ティックで何度連打しても true を返すのは 1 回だけ', () => {
    const { result } = renderHook(() => useSubmitGuard());

    const results: boolean[] = [];
    act(() => {
      for (let i = 0; i < 5; i += 1) results.push(result.current.beginSubmit());
    });

    expect(results).toEqual([true, false, false, false, false]);
  });

  test('endSubmit 後は送信中が解除され，再び送信を開始できる', () => {
    const { result } = renderHook(() => useSubmitGuard());

    act(() => {
      result.current.beginSubmit();
    });
    act(() => {
      result.current.endSubmit();
    });

    expect(result.current.submitting).toBe(false);

    let retried: boolean;
    act(() => {
      retried = result.current.beginSubmit();
    });

    expect(retried!).toBe(true);
    expect(result.current.submitting).toBe(true);
  });

  test('endSubmit の直後（再レンダリング前）でも同一ティックで再開始できる', () => {
    const { result } = renderHook(() => useSubmitGuard());

    let retried: boolean;
    act(() => {
      result.current.beginSubmit();
      result.current.endSubmit();
      retried = result.current.beginSubmit();
    });

    expect(retried!).toBe(true);
    expect(result.current.submitting).toBe(true);
  });

  test('送信中でない状態で endSubmit を呼んでも送信可能なまま', () => {
    const { result } = renderHook(() => useSubmitGuard());

    act(() => {
      result.current.endSubmit();
    });

    expect(result.current.submitting).toBe(false);

    let started: boolean;
    act(() => {
      started = result.current.beginSubmit();
    });
    expect(started!).toBe(true);
  });

  test('beginSubmit / endSubmit は再レンダリングをまたいで同じ関数を返す（依存配列に入れても再生成されない）', () => {
    const { result, rerender } = renderHook(() => useSubmitGuard());
    const { beginSubmit, endSubmit } = result.current;

    act(() => {
      result.current.beginSubmit();
    });
    rerender();

    expect(result.current.beginSubmit).toBe(beginSubmit);
    expect(result.current.endSubmit).toBe(endSubmit);
  });

  test('フックのインスタンスごとに送信状態は独立している', () => {
    const a = renderHook(() => useSubmitGuard());
    const b = renderHook(() => useSubmitGuard());

    act(() => {
      a.result.current.beginSubmit();
    });

    let startedB: boolean;
    act(() => {
      startedB = b.result.current.beginSubmit();
    });

    expect(startedB!).toBe(true);
  });
});
