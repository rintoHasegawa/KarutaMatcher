import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { MATCH_HISTORY_LOAD_MESSAGES } from '@/constants/messages';

import { HistoryLoadNotice } from './HistoryLoadNotice';

const base = { ready: false, failed: true, retrying: false, onRetry: () => {} };

test('失敗していなければ何も出さない', () => {
  render(<HistoryLoadNotice {...base} failed={false} />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test.each([
  ['1 度も取得できていなければ「対戦を決める」を使えないこと', false, MATCH_HISTORY_LOAD_MESSAGES.loadFailed],
  ['前回の履歴があれば最新が反映されないおそれ', true, MATCH_HISTORY_LOAD_MESSAGES.refreshFailed],
])('%sを警告する', (_label, ready, message) => {
  render(<HistoryLoadNotice {...base} ready={ready} />);
  expect(screen.getByRole('alert')).toHaveTextContent(message);
});

test('保存後の取り直しに失敗したら（outdated），「対戦を決める」を使えないことを警告する', () => {
  render(<HistoryLoadNotice {...base} ready outdated />);
  expect(screen.getByRole('alert')).toHaveTextContent(MATCH_HISTORY_LOAD_MESSAGES.reloadAfterSaveFailed);
});

test('「再試行」で取り直し，再試行の間は押せない', async () => {
  const onRetry = vi.fn();
  const { rerender } = render(<HistoryLoadNotice {...base} onRetry={onRetry} />);
  await userEvent.click(screen.getByRole('button', { name: '再試行' }));
  expect(onRetry).toHaveBeenCalledTimes(1);

  rerender(<HistoryLoadNotice {...base} onRetry={onRetry} retrying />);
  expect(screen.getByRole('button')).toBeDisabled();
});
