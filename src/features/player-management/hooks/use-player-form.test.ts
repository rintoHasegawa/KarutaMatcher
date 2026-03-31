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
});
