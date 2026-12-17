import { describe, test, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';

import { MatchHistoryFilter } from './MatchHistoryFilter';
import type { HistoryFilter } from '../utils/types';

const defaultFilter: HistoryFilter = {
  dateFrom: '',
  dateTo: '',
  playerName: '',
};

describe('MatchHistoryFilter', () => {
  test('フィルター入力欄が表示される', () => {
    render(<MatchHistoryFilter filter={defaultFilter} onFilterChange={vi.fn()} />);

    expect(screen.getByLabelText('開始日')).toBeInTheDocument();
    expect(screen.getByLabelText('終了日')).toBeInTheDocument();
    expect(screen.getByLabelText('選手名')).toBeInTheDocument();
    expect(screen.getByText('検索')).toBeInTheDocument();
    expect(screen.getByText('リセット')).toBeInTheDocument();
  });

  test('検索ボタンでフィルターが適用される', async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    render(<MatchHistoryFilter filter={defaultFilter} onFilterChange={onFilterChange} />);

    await user.type(screen.getByLabelText('選手名'), '山田');
    await user.click(screen.getByText('検索'));

    expect(onFilterChange).toHaveBeenCalledWith(
      expect.objectContaining({ playerName: '山田' }),
    );
  });

  test('リセットボタンでフィルターがクリアされる', async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    const filter: HistoryFilter = { dateFrom: '2026-01-01', dateTo: '2026-03-30', playerName: '山田' };
    render(<MatchHistoryFilter filter={filter} onFilterChange={onFilterChange} />);

    await user.click(screen.getByText('リセット'));

    expect(onFilterChange).toHaveBeenCalledWith({
      dateFrom: '',
      dateTo: '',
      playerName: '',
    });
  });
});

/**
 * 仕様（今回合意）: 選手名の検索欄は placeholder「名前・よみ・ローマ字」で，打った文字を変換しない．
 */
describe('MatchHistoryFilter 選手名の検索欄', () => {
  test('placeholder は「名前・よみ・ローマ字」', () => {
    render(<MatchHistoryFilter filter={defaultFilter} onFilterChange={vi.fn()} />);

    expect(screen.getByLabelText('選手名')).toHaveAttribute('placeholder', PLAYER_SEARCH_PLACEHOLDER);
    expect(PLAYER_SEARCH_PLACEHOLDER).toBe('名前・よみ・ローマ字');
  });

  test.each([
    ['カタカナ', 'ヤマダ'],
    ['ひらがな', 'やまだ'],
    ['ローマ字', 'yamada'],
  ])('%s を入力すると変換されずに欄に残り，そのまま検索条件になる', async (_label, keyword) => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    render(<MatchHistoryFilter filter={defaultFilter} onFilterChange={onFilterChange} />);

    await user.type(screen.getByLabelText('選手名'), keyword);
    expect(screen.getByLabelText('選手名')).toHaveValue(keyword);
    await user.click(screen.getByText('検索'));

    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({ playerName: keyword }));
  });

  test('IME 確定時もカタカナをひらがなに変換しない', async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    render(<MatchHistoryFilter filter={defaultFilter} onFilterChange={onFilterChange} />);
    const input = screen.getByLabelText('選手名');

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'ヤマダ' } });
    fireEvent.compositionEnd(input, { target: { value: 'ヤマダ' } });
    await user.click(screen.getByText('検索'));

    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({ playerName: 'ヤマダ' }));
  });
});
