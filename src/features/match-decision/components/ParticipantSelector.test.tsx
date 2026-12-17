import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';

import { ParticipantSelector } from './ParticipantSelector';
import type { MatchPlayer } from '../utils/types';

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
];

describe('ParticipantSelector', () => {
  const defaultProps = {
    players,
    selectedIds: new Set<string>(),
    onToggle: vi.fn(),
    onSelectAll: vi.fn(),
    onDeselectAll: vi.fn(),
  };

  test('全選手が未参加パネルに表示される', () => {
    render(<ParticipantSelector {...defaultProps} />);
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
    expect(screen.getByText('佐藤一郎')).toBeInTheDocument();
    expect(screen.getByText('未参加（3）')).toBeInTheDocument();
  });

  test('選択済み選手が参加パネルに表示される', () => {
    render(
      <ParticipantSelector {...defaultProps} selectedIds={new Set(['p1', 'p2'])} />,
    );
    expect(screen.getByText('参加（2）')).toBeInTheDocument();
    expect(screen.getByText('未参加（1）')).toBeInTheDocument();
    expect(screen.getByText('2 / 3 人選択中')).toBeInTheDocument();
  });

  test('全選択ボタンが動作する', async () => {
    const onSelectAll = vi.fn();
    render(<ParticipantSelector {...defaultProps} onSelectAll={onSelectAll} />);
    await userEvent.click(screen.getByText('全選択'));
    expect(onSelectAll).toHaveBeenCalled();
  });

  test('全解除ボタンが動作する', async () => {
    const onDeselectAll = vi.fn();
    render(<ParticipantSelector {...defaultProps} onDeselectAll={onDeselectAll} />);
    await userEvent.click(screen.getByText('全解除'));
    expect(onDeselectAll).toHaveBeenCalled();
  });

  test('検索で選手をフィルタできる', async () => {
    render(<ParticipantSelector {...defaultProps} />);
    const input = screen.getByPlaceholderText('名前・よみ・ローマ字');
    await userEvent.type(input, '山田');
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.queryByText('鈴木花子')).not.toBeInTheDocument();
  });

  test('未参加の選手をクリックすると onToggle が呼ばれる', async () => {
    const onToggle = vi.fn();
    render(<ParticipantSelector {...defaultProps} onToggle={onToggle} />);
    await userEvent.click(screen.getByText('山田太郎'));
    expect(onToggle).toHaveBeenCalledWith('p1');
  });

  test('参加の選手をクリックすると onToggle が呼ばれる', async () => {
    const onToggle = vi.fn();
    render(
      <ParticipantSelector
        {...defaultProps}
        selectedIds={new Set(['p1'])}
        onToggle={onToggle}
      />,
    );
    await userEvent.click(screen.getByText('山田太郎'));
    expect(onToggle).toHaveBeenCalledWith('p1');
  });

  /**
   * 仕様（今回合意）: 検索欄は打った文字を変換せず（カタカナ・ひらがなのまま残る），
   * 名前・よみ（ひらがな／カタカナ）・ローマ字で絞り込める．placeholder は「名前・よみ・ローマ字」．
   */
  describe('検索（よみ・ローマ字）', () => {
    const kanaPlayers: MatchPlayer[] = [
      { id: 'k1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: 'やまだたろう', is_active: true },
      { id: 'k2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: 'すずきはなこ', is_active: true },
      { id: 'k3', name: '大野一郎', rank: 'C', grade_option_id: null, name_kana: 'おおのいちろう', is_active: true },
    ];

    function searchInput() {
      return screen.getByPlaceholderText(PLAYER_SEARCH_PLACEHOLDER);
    }

    test.each([
      ['ローマ字（全体）', 'yamada'],
      ['ローマ字（途中まで）', 'yam'],
      ['ローマ字（大文字）', 'YAMADA'],
      ['ひらがな', 'やまだ'],
      ['カタカナ', 'ヤマダ'],
    ])('%s で絞り込める', async (_label, keyword) => {
      render(<ParticipantSelector {...defaultProps} players={kanaPlayers} />);

      await userEvent.type(searchInput(), keyword);

      expect(screen.getByText('山田太郎')).toBeInTheDocument();
      expect(screen.queryByText('鈴木花子')).not.toBeInTheDocument();
      expect(screen.queryByText('大野一郎')).not.toBeInTheDocument();
    });

    test('長音の表記ゆれ（おおの ← ono）でも絞り込める', async () => {
      render(<ParticipantSelector {...defaultProps} players={kanaPlayers} />);

      await userEvent.type(searchInput(), 'ono');

      expect(screen.getByText('大野一郎')).toBeInTheDocument();
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });

    test.each([
      ['カタカナ', 'ヤマダ'],
      ['ひらがな', 'やまだ'],
      ['ローマ字', 'yamada'],
    ])('打った %s は変換されずにそのまま欄に残る', async (_label, keyword) => {
      render(<ParticipantSelector {...defaultProps} players={kanaPlayers} />);

      await userEvent.type(searchInput(), keyword);

      expect(searchInput()).toHaveValue(keyword);
    });

    test('参加済みの選手もよみ・ローマ字で絞り込める', async () => {
      render(
        <ParticipantSelector {...defaultProps} players={kanaPlayers} selectedIds={new Set(['k1', 'k2'])} />,
      );

      await userEvent.type(searchInput(), 'suzuki');

      expect(screen.getByText('鈴木花子')).toBeInTheDocument();
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });

    test('一致しなければ「該当する選手がいません」を表示する', async () => {
      render(<ParticipantSelector {...defaultProps} players={kanaPlayers} />);

      await userEvent.type(searchInput(), 'zzz');

      expect(screen.getAllByText('該当する選手がいません').length).toBeGreaterThan(0);
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });
  });
});
