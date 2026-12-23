import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';

import { SavedMatchNotice } from './SavedMatchNotice';

test('保存の前から空の role="status" を置き，保存したら日付と試合番号を出す', () => {
  const { rerender } = render(<SavedMatchNotice match={null} />);
  const status = screen.getByRole('status');
  expect(status).toBeEmptyDOMElement();

  rerender(<SavedMatchNotice match={{ date: '2026-12-22', matchNo: 3 }} />);
  expect(screen.getByRole('status')).toBe(status);
  expect(status).toHaveTextContent(/^対戦データを保存しました（2026-12-22 第3試合）$/);
});

test('番号が分からなければ番号なしで保存を伝える', () => {
  render(<SavedMatchNotice match={{ date: '2026-12-22', matchNo: null }} />);
  expect(screen.getByRole('status')).toHaveTextContent(/^対戦データを保存しました$/);
});
