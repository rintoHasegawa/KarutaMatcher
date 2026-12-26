import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';

import { draftPlayer } from '@/test-utils/match-draft';

import { toMatchPlayer } from '../utils/types';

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

test('保存した組み合わせがあれば，日付・試合番号を付けた文章をコピーできる', async () => {
  const user = userEvent.setup();
  const [p1, p2, p3, p4, p5] = [1, 2, 3, 4, 5].map((n) => toMatchPlayer(draftPlayer(n)));
  const pairing = {
    pairs: [
      { player1: p1, player2: p2, rankDiff: 0, note: '', teamGroupId: 'g1' },
      { player1: p3, player2: p4, rankDiff: 0, note: '' },
    ],
    teamGroups: [{ id: 'g1', team1Name: '東', team2Name: '西' }],
    restPlayer: p5,
  };
  render(<SavedMatchNotice match={{ date: '2026-12-25', matchNo: 3, pairing }} />);

  await user.click(screen.getByRole('button', { name: '組み合わせをコピー' }));

  expect(await screen.findByText('コピーしました')).toBeInTheDocument();
  expect(await navigator.clipboard.readText()).toBe(
    '2026年12月25日(金) 第3試合\n\n【団体戦】東 vs 西\n選手1 - 選手2\n\n【個人戦】\n選手3 - 選手4\n\n休み: 選手5',
  );
  // 保存の表示の読み上げに，ボタンやコピーの結果を混ぜない
  expect(screen.getByRole('status')).toHaveTextContent(/^対戦データを保存しました（2026-12-25 第3試合）$/);
});

test('保存した組み合わせを確かめられなかったときは，コピーのボタンを出さない', () => {
  const { rerender } = render(<SavedMatchNotice match={null} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  rerender(<SavedMatchNotice match={{ date: '2026-12-25', matchNo: 3 }} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('保存した組み合わせがあれば，日付・試合番号を付けて大きく表示でき，保存の表示が消えると閉じる', async () => {
  const user = userEvent.setup();
  const [p1, p2, p3] = [1, 2, 3].map((n) => toMatchPlayer(draftPlayer(n)));
  const pairing = {
    pairs: [{ player1: p1, player2: p2, rankDiff: 0, note: '' }],
    teamGroups: [],
    restPlayer: p3,
  };
  const { rerender } = render(<SavedMatchNotice match={{ date: '2026-12-25', matchNo: 3, pairing }} />);

  await user.click(screen.getByRole('button', { name: '大きく表示' }));

  const dialog = screen.getByRole('dialog', { name: '2026年12月25日(金) 第3試合' });
  expect(within(dialog).getByRole('listitem')).toHaveTextContent('選手1-選手2');
  expect(within(dialog).getByText('休み: 選手3')).toBeInTheDocument();
  // 保存の表示の読み上げに，大きな表示の中身を混ぜない
  expect(screen.getByRole('status')).toHaveTextContent(/^対戦データを保存しました（2026-12-25 第3試合）$/);

  rerender(<SavedMatchNotice match={null} />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
