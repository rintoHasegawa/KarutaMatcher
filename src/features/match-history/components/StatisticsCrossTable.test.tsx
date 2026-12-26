import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import { createPlayer } from '@/test-utils/fixtures/player';
import { calculateStatistics } from '@/utils/statistics-calculator';

import { StatisticsCrossTable } from './StatisticsCrossTable';

const PLAYERS = [
  createPlayer({ id: 'y', name: '山田' }),
  createPlayer({ id: 's', name: '佐藤' }),
  createPlayer({ id: 't', name: '田中', deleted_at: '2026-12-01T00:00:00Z' }),
];
const played = (player1_id: string, player2_id: string, winner_id: string | null) =>
  createMatch({ player1_id, player2_id, winner_id });

/** 山田-佐藤: 山田の 2 勝 1 敗，佐藤-田中: 未記録 2 だけ，山田-田中: なし */
const STATS = calculateStatistics(
  [played('y', 's', 'y'), played('s', 'y', 'y'), played('y', 's', 's'), played('s', 't', null), played('t', 's', null)],
  PLAYERS,
);
const pick = (...ids: string[]) => ids.map((id) => STATS.find((s) => s.playerId === id)!);

const cell = (description: string | RegExp) => screen.getByRole('cell', { name: description });

describe('StatisticsCrossTable', () => {
  test('行と列に同じ順で選手を並べ，削除済みの選手には「(削除済み)」を付ける', () => {
    render(<StatisticsCrossTable statistics={pick('s', 't', 'y')} />);
    const names = ['佐藤', '田中(削除済み)', '山田'];
    expect(screen.getAllByRole('columnheader').slice(1).map((h) => h.textContent)).toEqual(names);
    expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(names);
  });

  test('マスは行の選手から見た「勝-負」で，行と列を入れ替えると逆になる．title と読み上げは同じ文', () => {
    render(<StatisticsCrossTable statistics={pick('y', 's', 't')} />);
    const yamada = cell('山田 対 佐藤: 3 回（2 勝 1 敗）');
    expect(yamada).toHaveTextContent(/^2-1$/);
    expect(yamada).toHaveAttribute('title', '山田 対 佐藤: 3 回（2 勝 1 敗）');
    expect(cell('佐藤 対 山田: 3 回（1 勝 2 敗）')).toHaveTextContent(/^1-2$/);
    // 位置: 山田の行の 2 列目（佐藤）
    const row = screen.getByRole('rowheader', { name: '山田' }).closest('tr')!;
    expect(within(row).getAllByRole('cell')[1]).toBe(yamada);
  });

  test('未記録だけの相手も空にせず「未記録N」を添え，回数に含める', () => {
    render(<StatisticsCrossTable statistics={pick('y', 's', 't')} />);
    expect(cell(/^佐藤 対 田中.*: 2 回（/)).toHaveTextContent('未記録2');
    expect(cell('山田 対 佐藤: 3 回（2 勝 1 敗）')).not.toHaveTextContent('未記録');
  });

  test('当たっていない組は空で「対戦なし」，自分自身は「対戦なし」とは別に扱う', () => {
    render(<StatisticsCrossTable statistics={pick('y', 's', 't')} />);
    const none = cell(/^山田 対 田中.*: 対戦なし$/);
    expect(none).toBeEmptyDOMElement();
    expect(none.title).toMatch(/対戦なし$/);
    expect(screen.getAllByRole('cell', { name: '自分自身' })).toHaveLength(3);
  });

  test('表に出ていない選手との対戦があるときだけ，未記録を含む回数の注記を出す', () => {
    const { rerender } = render(<StatisticsCrossTable statistics={pick('y', 's', 't')} />);
    expect(screen.queryByText(/表に出ていない選手/)).not.toBeInTheDocument();
    rerender(<StatisticsCrossTable statistics={pick('y', 's')} />);
    expect(screen.getByText(/表に出ていない選手との対戦が 2 回/)).toBeInTheDocument();
  });
});
