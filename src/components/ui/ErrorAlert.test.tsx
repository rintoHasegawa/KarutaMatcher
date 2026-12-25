import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { ErrorAlert } from './ErrorAlert';

const BASE = 'rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700';

describe('ErrorAlert', () => {
  test.each([
    ['追加のクラスなし', undefined, BASE],
    ['追加のクラスあり', 'mb-3', `mb-3 ${BASE}`],
  ])('メッセージを alert として赤枠で出す（%s）', (_label, className, expected) => {
    render(<ErrorAlert className={className}>保存に失敗しました</ErrorAlert>);

    const alert = screen.getByRole('alert');
    expect(alert.tagName).toBe('P');
    expect(alert).toHaveTextContent('保存に失敗しました');
    expect(alert.getAttribute('class')).toBe(expected);
  });
});
