import { act, renderHook } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { usePlayerForm } from './use-player-form';

describe('usePlayerForm', () => {
  test('初期値が正しく設定される', () => {
    const { result } = renderHook(() => usePlayerForm());

    expect(result.current.formData.name).toBe('');
    expect(result.current.formData.rank).toBe('C');
    expect(result.current.formData.isGuest).toBe(false);
  });

  test('初期データを渡すと上書きされる', () => {
    const { result } = renderHook(() => usePlayerForm({ name: '山田太郎', rank: 'A' }));

    expect(result.current.formData.name).toBe('山田太郎');
    expect(result.current.formData.rank).toBe('A');
  });

  test('フィールドを更新できる', () => {
    const { result } = renderHook(() => usePlayerForm());

    act(() => {
      result.current.updateField('name', 'テスト選手');
    });

    expect(result.current.formData.name).toBe('テスト選手');
  });

  test('名前が空の場合にバリデーションエラーになる', () => {
    const { result } = renderHook(() => usePlayerForm());

    let isValid: boolean;
    act(() => {
      isValid = result.current.validate();
    });

    expect(isValid!).toBe(false);
    expect(result.current.errors.name).toBe('名前を入力してください');
  });

  test('名前が入力されている場合はバリデーション成功', () => {
    const { result } = renderHook(() => usePlayerForm({ name: 'テスト', nameKana: 'テスト' }));

    let isValid: boolean;
    act(() => {
      isValid = result.current.validate();
    });

    expect(isValid!).toBe(true);
    expect(result.current.errors.name).toBeUndefined();
  });

  test('フィールド更新時にエラーがクリアされる', () => {
    const { result } = renderHook(() => usePlayerForm());

    act(() => {
      result.current.validate();
    });
    expect(result.current.errors.name).toBeDefined();

    act(() => {
      result.current.updateField('name', 'テスト');
    });
    expect(result.current.errors.name).toBeUndefined();
  });

  // 仕様: 1 回の登録操作で選手は 1 件だけ作成される（2 回目の送信は無視される）
  // ※ 二重送信の挙動は docs/04_SPEC/ に未記載のため，タスク指示の期待挙動を仕様として扱う
  describe('二重送信ガード', () => {
    test('初期状態では送信中ではない', () => {
      const { result } = renderHook(() => usePlayerForm());

      expect(result.current.submitting).toBe(false);
    });

    test('beginSubmit は 1 回目は true を返し，送信中状態になる', () => {
      const { result } = renderHook(() => usePlayerForm());

      let started: boolean;
      act(() => {
        started = result.current.beginSubmit();
      });

      expect(started!).toBe(true);
      expect(result.current.submitting).toBe(true);
    });

    test('送信中の 2 回目の beginSubmit は false を返す（同一ティックでも弾く）', () => {
      const { result } = renderHook(() => usePlayerForm());

      // 再レンダリングを挟まず同一ティックで 2 回呼ぶ（連打の再現）
      let first: boolean;
      let second: boolean;
      act(() => {
        first = result.current.beginSubmit();
        second = result.current.beginSubmit();
      });

      expect(first!).toBe(true);
      expect(second!).toBe(false);
    });

    test('同一ティックで何度連打しても true を返すのは 1 回だけ', () => {
      const { result } = renderHook(() => usePlayerForm());

      const results: boolean[] = [];
      act(() => {
        for (let i = 0; i < 5; i += 1) {
          results.push(result.current.beginSubmit());
        }
      });

      expect(results.filter(Boolean)).toHaveLength(1);
      expect(results[0]).toBe(true);
    });

    test('endSubmit 後は再び送信できる（失敗時にフォームがロックされない）', () => {
      const { result } = renderHook(() => usePlayerForm());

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

    test('送信中でない状態で endSubmit を呼んでも送信可能なまま', () => {
      const { result } = renderHook(() => usePlayerForm());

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

    test('送信中でもフォームの入力値・バリデーションは通常どおり扱える', () => {
      const { result } = renderHook(() => usePlayerForm({ name: 'テスト', nameKana: 'テスト' }));

      act(() => {
        result.current.beginSubmit();
      });

      let isValid: boolean;
      act(() => {
        isValid = result.current.validate();
      });

      expect(isValid!).toBe(true);
      expect(result.current.submitting).toBe(true);
    });
  });

  /**
   * 仕様（SPEC_01「選手管理 > 送信失敗の表示」）:
   * 送信失敗時はエラーメッセージを表示して再送信できる状態に戻し，次の送信開始時にメッセージを消す．
   */
  describe('送信失敗メッセージ', () => {
    test('初期状態ではエラーメッセージは無い', () => {
      const { result } = renderHook(() => usePlayerForm());

      expect(result.current.submitError).toBeNull();
    });

    test('failSubmit でメッセージが記録され，送信中が解除される', () => {
      const { result } = renderHook(() => usePlayerForm());

      act(() => {
        result.current.beginSubmit();
      });
      act(() => {
        result.current.failSubmit('登録に失敗しました');
      });

      expect(result.current.submitError).toBe('登録に失敗しました');
      expect(result.current.submitting).toBe(false);
    });

    test('failSubmit 後は再び送信でき，送信開始でメッセージが消える', () => {
      const { result } = renderHook(() => usePlayerForm());

      act(() => {
        result.current.beginSubmit();
      });
      act(() => {
        result.current.failSubmit('登録に失敗しました');
      });

      let retried: boolean;
      act(() => {
        retried = result.current.beginSubmit();
      });

      expect(retried!).toBe(true);
      expect(result.current.submitting).toBe(true);
      expect(result.current.submitError).toBeNull();
    });
  });
});
