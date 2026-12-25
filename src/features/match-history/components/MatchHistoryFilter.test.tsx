import { useState } from 'react';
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

/** 仕様: 月を選ぶとその月で絞り込んで日付の欄にも反映し，入力途中の選手名は「検索」を押すまで条件に入れない */
describe('MatchHistoryFilter 月の操作', () => {
  const MAY: HistoryFilter = { dateFrom: '2026-05-01', dateTo: '2026-05-31', playerName: '' };

  /** 条件を親で持つ（画面と同じ使い方） */
  function setup(initial: HistoryFilter) {
    const onFilterChange = vi.fn();
    function Parent() {
      const [filter, setFilter] = useState(initial);
      return (
        <>
          <MatchHistoryFilter
            filter={filter}
            onFilterChange={(next) => {
              onFilterChange(next);
              setFilter(next);
            }}
          />
          <button onClick={() => setFilter({ dateFrom: '2025-01-01', dateTo: '', playerName: '佐藤' })}>外から変更</button>
        </>
      );
    }
    render(<Parent />);
    return { onFilterChange, user: userEvent.setup() };
  }

  function expectInputs(dateFrom: string, dateTo: string, playerName: string) {
    expect(screen.getByLabelText('開始日')).toHaveValue(dateFrom);
    expect(screen.getByLabelText('終了日')).toHaveValue(dateTo);
    expect(screen.getByLabelText('選手名')).toHaveValue(playerName);
  }

  test('月を送ると日付の欄と表示が変わり，入力途中の選手名は欄に残るが条件には入らない', async () => {
    const { onFilterChange, user } = setup(MAY);
    await user.type(screen.getByLabelText('選手名'), '山田');

    await user.click(screen.getByRole('button', { name: '次の月' }));

    expect(onFilterChange.mock.calls).toEqual([[{ dateFrom: '2026-06-01', dateTo: '2026-06-30', playerName: '' }]]);
    expectInputs('2026-06-01', '2026-06-30', '山田');
    expect(screen.getByText('2026年6月')).toBeInTheDocument();

    await user.click(screen.getByText('検索'));
    expect(onFilterChange).toHaveBeenLastCalledWith({ dateFrom: '2026-06-01', dateTo: '2026-06-30', playerName: '山田' });
  });

  test('検索済みの選手名は，書き換えている途中でも元の条件のまま月だけを変える', async () => {
    const { onFilterChange, user } = setup({ ...MAY, playerName: '山田' });
    await user.type(screen.getByLabelText('選手名'), '太');

    await user.click(screen.getByRole('button', { name: '全期間' }));

    expect(onFilterChange).toHaveBeenLastCalledWith({ dateFrom: '', dateTo: '', playerName: '山田' });
    expectInputs('', '', '山田太');
    expect(screen.getByText('月の指定なし')).toBeInTheDocument();
  });

  test('外から条件が変わったら欄を合わせる', async () => {
    const { user } = setup(MAY);
    await user.click(screen.getByText('外から変更'));
    expectInputs('2025-01-01', '', '佐藤');
  });

  test('外から条件が変わっても，入力途中の選手名は消さない', async () => {
    const { user } = setup(MAY);
    await user.type(screen.getByLabelText('選手名'), '山田');
    await user.click(screen.getByText('外から変更'));
    expectInputs('2025-01-01', '', '山田');
  });
});
