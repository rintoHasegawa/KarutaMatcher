import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { PlayerStatistics } from '@/types/statistics';

import { StatisticsView } from './StatisticsView';
import type { StatisticsFilter } from '../utils/types';

const defaultFilter: StatisticsFilter = { dateFrom: '', dateTo: '' };

function createPlayerStat(overrides?: Partial<PlayerStatistics>): PlayerStatistics {
  return {
    playerId: 'p1',
    playerName: '山田太郎',
    playerNameKana: 'ヤマダタロウ',
    isDeleted: false,
    rank: 'A',
    matchesPlayed: 10,
    wins: 7,
    losses: 3,
    unrecorded: 0,
    winRate: 70,
    headToHead: [
      { opponentId: 'p2', opponentName: '鈴木花子', opponentDeleted: false, matches: 5, wins: 3, losses: 2 },
    ],
    gradeStats: [
      { rank: 'B', matches: 5, wins: 3, winRate: 60 },
      { rank: 'C', matches: 3, wins: 2, winRate: 66.7 },
    ],
    ...overrides,
  };
}

describe('StatisticsView', () => {
  test('統計データがない場合メッセージを表示する', () => {
    render(
      <StatisticsView statistics={[]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );
    expect(screen.getByText('統計データがありません')).toBeInTheDocument();
  });

  test('選手統計を表示する', () => {
    const stat = createPlayerStat();
    render(
      <StatisticsView statistics={[stat]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('70%')).toBeInTheDocument();
  });

  test('詳細ボタンで直接対決・級別勝率が表示される', async () => {
    const user = userEvent.setup();
    const stat = createPlayerStat();
    render(
      <StatisticsView statistics={[stat]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    await user.click(screen.getByRole('button', { name: '詳細' }));
    expect(screen.getByText('直接対決')).toBeInTheDocument();
    expect(screen.getByText('級別勝率')).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
  });

  test('期間プリセットボタンが表示される', () => {
    render(
      <StatisticsView statistics={[]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    expect(screen.getByText('直近7日')).toBeInTheDocument();
    expect(screen.getByText('直近30日')).toBeInTheDocument();
    expect(screen.getByText('直近90日')).toBeInTheDocument();
    expect(screen.getByText('全期間')).toBeInTheDocument();
  });

  test('プリセットボタンでフィルターが変更される', async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    render(
      <StatisticsView statistics={[]} filter={defaultFilter} onFilterChange={onFilterChange} />,
    );

    await user.click(screen.getByText('直近30日'));

    expect(onFilterChange).toHaveBeenCalledWith(
      expect.objectContaining({
        dateFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        dateTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }),
    );
  });
});

/** 統計テーブルの選手行（「詳細」/「閉じる」ボタンを持つ行）を選手名で取得する */
function getPlayerRow(playerName: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find(
      (r) =>
        within(r).queryAllByRole('cell')[0]?.textContent === playerName &&
        within(r).queryByRole('button', { name: /^(詳細|閉じる)$/ }) !== null,
    );
  if (!row) throw new Error(`選手行が見つからない: ${playerName}`);
  return row;
}

describe('StatisticsView（Issue #155: 狭い幅での表示の振る舞い）', () => {
  const yamada = createPlayerStat();
  const suzuki = createPlayerStat({
    playerId: 'p2',
    playerName: '鈴木花子',
    playerNameKana: 'スズキハナコ',
    rank: 'B',
    matchesPlayed: 4,
    wins: 1,
    losses: 2,
    unrecorded: 1,
    winRate: 25,
    headToHead: [
      { opponentId: 'p3', opponentName: '佐藤一郎', opponentDeleted: false, matches: 4, wins: 1, losses: 2 },
    ],
    gradeStats: [{ rank: 'D', matches: 4, wins: 1, winRate: 25 }],
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('列を減らさず，全列の見出しを表示する', () => {
    render(
      <StatisticsView statistics={[yamada]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual(['選手名', '級', '区分', '対戦数', '勝', '負', '未記録', '勝率', '詳細']);
  });

  test('各行に選手名・級・区分・対戦数・勝・負・未記録・勝率のセルが揃う', () => {
    render(
      <StatisticsView
        statistics={[createPlayerStat({ gradeLabel: '一般', unrecorded: 2 })]}
        filter={defaultFilter}
        onFilterChange={vi.fn()}
      />,
    );

    const row = getPlayerRow('山田太郎');
    const cells = within(row).getAllByRole('cell').map((td) => td.textContent);
    expect(cells).toEqual(['山田太郎', 'A', '一般', '10', '7', '3', '2', '70%', '詳細']);
  });

  test('区分が無い選手は区分セルに「-」を表示する', () => {
    render(
      <StatisticsView statistics={[yamada]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    const row = getPlayerRow('山田太郎');
    expect(within(row).getAllByRole('cell')[2]).toHaveTextContent('-');
  });

  test('「詳細」で展開行に直接対決・級別勝率の内容が出て，「閉じる」で閉じる', async () => {
    const user = userEvent.setup();
    render(
      <StatisticsView statistics={[yamada]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    await user.click(screen.getByRole('button', { name: '詳細' }));

    expect(screen.getByRole('heading', { name: '直接対決' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '級別勝率' })).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(screen.getByText('66.7%')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '詳細' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '閉じる' }));

    expect(screen.queryByRole('heading', { name: '直接対決' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '級別勝率' })).not.toBeInTheDocument();
    expect(screen.queryByText('鈴木花子')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '詳細' })).toBeInTheDocument();
  });

  test('展開行は対象選手の行の直後に表に属する行として出る', async () => {
    const user = userEvent.setup();
    render(
      <StatisticsView
        statistics={[yamada, suzuki]}
        filter={defaultFilter}
        onFilterChange={vi.fn()}
      />,
    );

    const yamadaRow = getPlayerRow('山田太郎');
    await user.click(within(yamadaRow).getByRole('button', { name: '詳細' }));

    const detailRow = yamadaRow.nextElementSibling as HTMLElement;
    expect(detailRow.tagName).toBe('TR');
    expect(within(detailRow).getByRole('heading', { name: '直接対決' })).toBeInTheDocument();
    expect(within(detailRow).getByRole('heading', { name: '級別勝率' })).toBeInTheDocument();
    // 展開行は全列にまたがる
    expect(detailRow.querySelector('td')).toHaveAttribute('colspan', '9');
  });

  test('別の選手の「詳細」を押すとその選手の詳細に切り替わる', async () => {
    const user = userEvent.setup();
    render(
      <StatisticsView
        statistics={[yamada, suzuki]}
        filter={defaultFilter}
        onFilterChange={vi.fn()}
      />,
    );

    const yamadaRow = getPlayerRow('山田太郎');
    await user.click(within(yamadaRow).getByRole('button', { name: '詳細' }));
    expect(screen.getByText('60%')).toBeInTheDocument();

    const suzukiRow = getPlayerRow('鈴木花子');
    await user.click(within(suzukiRow).getByRole('button', { name: '詳細' }));

    // 鈴木花子の詳細（相手: 佐藤一郎，級 D）が出て，山田太郎の詳細は閉じる
    expect(screen.getByText('佐藤一郎')).toBeInTheDocument();
    expect(screen.queryByText('60%')).not.toBeInTheDocument();
    expect(screen.queryByText('66.7%')).not.toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: '直接対決' })).toHaveLength(1);
    expect(within(yamadaRow).getByRole('button', { name: '詳細' })).toBeInTheDocument();
    expect(within(suzukiRow).getByRole('button', { name: '閉じる' })).toBeInTheDocument();
  });

  test('直接対決・級別勝率が空の選手は「データなし」を表示する', async () => {
    const user = userEvent.setup();
    render(
      <StatisticsView
        statistics={[createPlayerStat({ headToHead: [], gradeStats: [] })]}
        filter={defaultFilter}
        onFilterChange={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: '詳細' }));
    expect(screen.getAllByText('データなし')).toHaveLength(2);
  });

  test.each([
    // 仕様（Issue #223）: 今日を含めて n 日分（開始日・終了日とも含む）
    { label: '直近7日', dateFrom: '2026-12-08' },
    { label: '直近30日', dateFrom: '2026-11-15' },
    { label: '直近90日', dateFrom: '2026-09-16' },
  ])('「$label」で開始日 $dateFrom・終了日 今日 が渡る（今日を含めて n 日分）', async ({ label, dateFrom }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    render(
      <StatisticsView statistics={[]} filter={defaultFilter} onFilterChange={onFilterChange} />,
    );

    await user.click(screen.getByRole('button', { name: label }));

    expect(onFilterChange).toHaveBeenCalledTimes(1);
    expect(onFilterChange).toHaveBeenCalledWith({ dateFrom, dateTo: '2026-12-14' });
  });

  test('「全期間」で開始日・終了日が空に戻る', async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    render(
      <StatisticsView
        statistics={[yamada]}
        filter={{ dateFrom: '2026-11-14', dateTo: '2026-12-14' }}
        onFilterChange={onFilterChange}
      />,
    );

    await user.click(screen.getByRole('button', { name: '全期間' }));

    expect(onFilterChange).toHaveBeenCalledTimes(1);
    expect(onFilterChange).toHaveBeenCalledWith({ dateFrom: '', dateTo: '' });
  });

  test('期間プリセットと「全期間」は押せるボタンとして全て表示される', () => {
    render(
      <StatisticsView statistics={[yamada]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    for (const name of ['直近7日', '直近30日', '直近90日', '全期間']) {
      expect(screen.getByRole('button', { name })).toBeEnabled();
    }
  });

  test('0 件のときは「統計データがありません」を表示し，表を出さない', () => {
    render(
      <StatisticsView statistics={[]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    expect(screen.getByText('統計データがありません')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  test('対戦数 0 の選手は勝率に「-」を表示する', () => {
    render(
      <StatisticsView
        statistics={[createPlayerStat({ matchesPlayed: 0, wins: 0, losses: 0, winRate: 0 })]}
        filter={defaultFilter}
        onFilterChange={vi.fn()}
      />,
    );

    const row = getPlayerRow('山田太郎');
    expect(within(row).getAllByRole('cell')[7]).toHaveTextContent('-');
  });
});

// 仕様（SPEC_01「統計画面」）: 削除済み選手は統計テーブルの選手名・直接対決の相手名とも，
// 対戦履歴画面と同じくグレーアウト+「(削除済み)」ラベルで表示する
describe('StatisticsView: 削除済みの選手の表示', () => {
  test('統計テーブルの削除済みの選手名に半角の (削除済み) が付き，グレーで表示される', () => {
    const deleted = createPlayerStat({ playerId: 'pd', playerName: '削除太郎', isDeleted: true });
    render(
      <StatisticsView statistics={[deleted]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    const name = screen.getByText('削除太郎(削除済み)');
    expect(name.className).toContain('text-gray-400');
    expect(screen.queryByText(/（削除済み）/)).not.toBeInTheDocument();
  });

  test('削除されていない選手名には (削除済み) を付けない', () => {
    render(
      <StatisticsView statistics={[createPlayerStat()]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.queryByText(/削除済み/)).not.toBeInTheDocument();
  });

  test('直接対決の相手が削除済みなら相手名に (削除済み) が付き，削除されていない相手には付かない', async () => {
    const user = userEvent.setup();
    const stat = createPlayerStat({
      headToHead: [
        { opponentId: 'pd', opponentName: '削除太郎', opponentDeleted: true, matches: 2, wins: 1, losses: 1 },
        { opponentId: 'p2', opponentName: '鈴木花子', opponentDeleted: false, matches: 1, wins: 1, losses: 0 },
      ],
    });
    render(
      <StatisticsView statistics={[stat]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    await user.click(screen.getByRole('button', { name: '詳細' }));

    const deletedOpponent = screen.getByText('削除太郎(削除済み)');
    expect(deletedOpponent.className).toContain('text-gray-400');
    expect(screen.getByText('鈴木花子').textContent).toBe('鈴木花子');
    expect(screen.queryByText('鈴木花子(削除済み)')).not.toBeInTheDocument();
  });
});
