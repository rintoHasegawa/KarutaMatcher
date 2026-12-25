import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { PlayerStatistics } from '@/types/statistics';

import { StatisticsView } from './StatisticsView';
import type { StatisticsFilter } from '../utils/types';

// ブラウザの保存だけを差し替える（CSV の中身は実物で組み立てる）
const downloadCsv = vi.hoisted(() => vi.fn<(fileName: string, csv: string) => void>());
vi.mock('@/utils/download-csv', () => ({ downloadCsv }));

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
    attendanceDays: 6,
    rests: 1,
    headToHead: [
      { opponentId: 'p2', opponentName: '鈴木花子', opponentDeleted: false, matches: 5, wins: 3, losses: 2 },
    ],
    gradeStats: [
      { rank: 'B', matches: 5, wins: 3, winRate: 60 },
      { rank: 'C', matches: 3, wins: 2, winRate: 66.7 },
    ],
    monthlyStats: [{ month: '2026-12', matchesPlayed: 10, wins: 7, losses: 3, winRate: 70, attendanceDays: 6, rests: 1 }],
    ...overrides,
  };
}

const HEADER_LABELS = ['選手名', '級', '区分', '対戦数', '勝', '負', '未記録', '勝率', '参加日数', '休み'];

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

  test('選手名を押すと直接対決・級別勝率が表示される', async () => {
    const user = userEvent.setup();
    const stat = createPlayerStat();
    render(
      <StatisticsView statistics={[stat]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    await user.click(getNameButton('山田太郎'));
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

/** 詳細を開閉する選手名のボタンを取得する（name は表示どおりの選手名．▼ / ▲ は名前に含まれない） */
function getNameButton(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

/** 統計テーブルの選手行（選手名のボタンを持つ行）を選手名で取得する */
function getPlayerRow(playerName: string): HTMLElement {
  const row = getNameButton(playerName).closest('tr');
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

  test('列を減らさず全列の見出しを表示し，「詳細」列は無い', () => {
    render(
      <StatisticsView statistics={[yamada]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    // 見出しの文字の後ろには，並べ替えの向きを示す記号が 1 つ付く
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent?.replace(/[▲▼↕]$/, ''));
    expect(headers).toEqual(HEADER_LABELS);
  });

  test('各行に選手名・級・区分・対戦数・勝・負・未記録・勝率・参加日数・休みのセルが揃う', () => {
    render(
      <StatisticsView
        statistics={[createPlayerStat({ gradeLabel: '一般', unrecorded: 2 })]}
        filter={defaultFilter}
        onFilterChange={vi.fn()}
      />,
    );

    const row = getPlayerRow('山田太郎');
    const cells = within(row).getAllByRole('cell').map((td) => td.textContent);
    expect(cells).toEqual(['山田太郎▼', 'A', '一般', '10', '7', '3', '2', '70%', '6', '1']);
  });

  test('区分が無い選手は区分セルに「-」を表示する', () => {
    render(
      <StatisticsView statistics={[yamada]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    const row = getPlayerRow('山田太郎');
    expect(within(row).getAllByRole('cell')[2]).toHaveTextContent('-');
  });

  test('選手名を押すと展開行に直接対決・級別勝率の内容が出て，もう一度押すと閉じる', async () => {
    const user = userEvent.setup();
    render(
      <StatisticsView statistics={[yamada]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    await user.click(getNameButton('山田太郎'));

    expect(screen.getByRole('heading', { name: '直接対決' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '級別勝率' })).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(screen.getByText('66.7%')).toBeInTheDocument();

    await user.click(getNameButton('山田太郎'));

    expect(screen.queryByRole('heading', { name: '直接対決' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '級別勝率' })).not.toBeInTheDocument();
    expect(screen.queryByText('鈴木花子')).not.toBeInTheDocument();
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
    await user.click(getNameButton('山田太郎'));

    const detailRow = yamadaRow.nextElementSibling as HTMLElement;
    expect(detailRow.tagName).toBe('TR');
    expect(within(detailRow).getByRole('heading', { name: '直接対決' })).toBeInTheDocument();
    expect(within(detailRow).getByRole('heading', { name: '級別勝率' })).toBeInTheDocument();
    // 展開行は全列にまたがる
    expect(detailRow.querySelector('td')).toHaveAttribute('colspan', String(HEADER_LABELS.length));
  });

  test('別の選手の選手名を押すとその選手の詳細に切り替わる', async () => {
    const user = userEvent.setup();
    render(
      <StatisticsView
        statistics={[yamada, suzuki]}
        filter={defaultFilter}
        onFilterChange={vi.fn()}
      />,
    );

    const yamadaRow = getPlayerRow('山田太郎');
    await user.click(getNameButton('山田太郎'));
    expect(screen.getByText('60%')).toBeInTheDocument();

    const suzukiRow = getPlayerRow('鈴木花子');
    await user.click(getNameButton('鈴木花子'));

    // 鈴木花子の詳細（相手: 佐藤一郎，級 D）が出て，山田太郎の詳細は閉じる
    expect(screen.getByText('佐藤一郎')).toBeInTheDocument();
    expect(screen.queryByText('60%')).not.toBeInTheDocument();
    expect(screen.queryByText('66.7%')).not.toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: '直接対決' })).toHaveLength(1);
    expect(getNameButton('山田太郎')).toHaveAttribute('aria-expanded', 'false');
    expect(getNameButton('鈴木花子')).toHaveAttribute('aria-expanded', 'true');
    expect(within(yamadaRow).getAllByRole('cell')[0]).toHaveTextContent('山田太郎▼');
    expect(within(suzukiRow).getAllByRole('cell')[0]).toHaveTextContent('鈴木花子▲');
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

    await user.click(getNameButton('山田太郎'));
    expect(screen.getAllByText('データなし')).toHaveLength(2);
  });

  test.each([
    // 仕様（Issue #223）: 今日を含めて n 日分（開始日・終了日とも含む）
    { label: '直近7日', dateFrom: '2026-12-08' },
    { label: '直近30日', dateFrom: '2026-11-15' },
    { label: '直近90日', dateFrom: '2026-09-16' },
  ])('「$label」で開始日 $dateFrom，終了日 今日 が渡る（今日を含めて n 日分）', async ({ label, dateFrom }) => {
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

    await user.click(getNameButton('山田太郎'));

    const deletedOpponent = screen.getByText('削除太郎(削除済み)');
    expect(deletedOpponent.className).toContain('text-gray-400');
    expect(screen.getByText('鈴木花子').textContent).toBe('鈴木花子');
    expect(screen.queryByText('鈴木花子(削除済み)')).not.toBeInTheDocument();
  });
});

// 仕様（SPEC_01「統計画面」）: 選手名を押すと詳細が開き，もう一度押すと閉じる．開閉の状態は選手名の右の ▼ / ▲ で示す
describe('StatisticsView: 選手名での詳細の開閉', () => {
  test('開閉に合わせて ▼ / ▲ と aria-expanded が切り替わり，ボタンの名前は選手名のまま変わらない', async () => {
    const user = userEvent.setup();
    render(
      <StatisticsView statistics={[createPlayerStat()]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    // 最初は閉じている
    expect(getNameButton('山田太郎')).toHaveAttribute('aria-expanded', 'false');
    expect(getNameButton('山田太郎').textContent).toBe('山田太郎▼');
    expect(screen.queryByRole('heading', { name: '直接対決' })).not.toBeInTheDocument();

    await user.click(getNameButton('山田太郎'));
    expect(getNameButton('山田太郎')).toHaveAttribute('aria-expanded', 'true');
    expect(getNameButton('山田太郎').textContent).toBe('山田太郎▲');

    await user.click(getNameButton('山田太郎'));
    expect(getNameButton('山田太郎')).toHaveAttribute('aria-expanded', 'false');
    expect(getNameButton('山田太郎').textContent).toBe('山田太郎▼');
  });

  test('「詳細」「閉じる」のボタンは，開く前も開いた後も無い', async () => {
    const user = userEvent.setup();
    render(
      <StatisticsView statistics={[createPlayerStat()]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    expect(screen.queryByRole('button', { name: /詳細|閉じる/ })).not.toBeInTheDocument();
    await user.click(getNameButton('山田太郎'));
    expect(screen.getByRole('heading', { name: '直接対決' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /詳細|閉じる/ })).not.toBeInTheDocument();
  });

  test.each([
    { label: 'Enter', key: '{Enter}' },
    { label: 'スペース', key: ' ' },
  ])('キーボード（Tab で選手名に移動して $label）でも開閉できる', async ({ key }) => {
    const user = userEvent.setup();
    render(
      <StatisticsView statistics={[createPlayerStat()]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    // 並べ替えのプルダウン → 見出し 10 列 → 選手名の順にフォーカスが当たる
    screen.getByRole('combobox').focus();
    for (const label of HEADER_LABELS) {
      await user.tab();
      expect(screen.getByRole('button', { name: label })).toHaveFocus();
    }
    await user.tab();
    expect(getNameButton('山田太郎')).toHaveFocus();

    await user.keyboard(key);
    expect(screen.getByRole('heading', { name: '直接対決' })).toBeInTheDocument();
    // 続けて閉じられるよう，フォーカスは選手名に残る
    expect(getNameButton('山田太郎')).toHaveFocus();

    await user.keyboard(key);
    expect(screen.queryByRole('heading', { name: '直接対決' })).not.toBeInTheDocument();
  });

  test('削除済みの選手も，選手名を押して詳細を開閉できる', async () => {
    const user = userEvent.setup();
    const deleted = createPlayerStat({ playerId: 'pd', playerName: '削除太郎', isDeleted: true });
    render(
      <StatisticsView statistics={[deleted]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    await user.click(getNameButton('削除太郎(削除済み)'));
    expect(getNameButton('削除太郎(削除済み)')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('heading', { name: '直接対決' })).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();

    await user.click(getNameButton('削除太郎(削除済み)'));
    expect(screen.queryByRole('heading', { name: '直接対決' })).not.toBeInTheDocument();
  });
});

/** 選手名の並び（表示順） */
function shownNames(): string[] {
  return screen
    .getAllByRole('button', { expanded: false })
    .map((button) => button.textContent?.replace(/[▲▼]$/, '') ?? '');
}

const header = (label: string) => screen.getByRole('columnheader', { name: label });
const pressHeader = (label: string) => userEvent.click(within(header(label)).getByRole('button'));

/** 今並べ替えている見出しと向き */
function sortedHeaders() {
  return screen
    .getAllByRole('columnheader')
    // 開いた詳細の中の表の見出しは並べ替えられない（aria-sort が無い）
    .filter((th) => th.hasAttribute('aria-sort') && th.getAttribute('aria-sort') !== 'none')
    .map((th) => [th.getAttribute('aria-label'), th.getAttribute('aria-sort')]);
}

/** プルダウンに今見えている文字 */
function shownSortOption(): string | undefined {
  const select = screen.getByRole<HTMLSelectElement>('combobox');
  return select.selectedOptions[0]?.textContent ?? undefined;
}

// 読み・級・区分・勝率のどれで並べても順が変わる 3 人（読みの順: あ → い → う）
const AO = createPlayerStat({
  playerId: 'a', playerName: '青', playerNameKana: 'あお', rank: 'C', gradeLabel: '二年', gradeSortOrder: 2,
  matchesPlayed: 4, wins: 1, losses: 3, unrecorded: 0, winRate: 25, attendanceDays: 3, rests: 0,
});
const ITO = createPlayerStat({
  playerId: 'i', playerName: '伊藤', playerNameKana: 'いとう', rank: 'A', gradeLabel: undefined, gradeSortOrder: undefined,
  matchesPlayed: 9, wins: 0, losses: 0, unrecorded: 9, winRate: 0, attendanceDays: 2, rests: 4,
});
const UEDA = createPlayerStat({
  playerId: 'u', playerName: '上田', playerNameKana: 'うえだ', rank: 'B', gradeLabel: '一年', gradeSortOrder: 1,
  matchesPlayed: 2, wins: 2, losses: 0, unrecorded: 0, winRate: 100, attendanceDays: 5, rests: 1,
});
const THREE = [UEDA, AO, ITO];

describe('StatisticsView: 見出しでの並べ替え', () => {
  const renderView = () =>
    render(<StatisticsView statistics={THREE} filter={defaultFilter} onFilterChange={vi.fn()} />);

  test.each([
    { label: '級', first: 'ascending', once: ['伊藤', '上田', '青'], twice: ['青', '上田', '伊藤'] },
    { label: '区分', first: 'ascending', once: ['上田', '青', '伊藤'], twice: ['青', '上田', '伊藤'] },
    { label: '対戦数', first: 'descending', once: ['伊藤', '青', '上田'], twice: ['上田', '青', '伊藤'] },
    { label: '勝', first: 'descending', once: ['上田', '青', '伊藤'], twice: ['伊藤', '青', '上田'] },
    { label: '負', first: 'descending', once: ['青', '伊藤', '上田'], twice: ['伊藤', '上田', '青'] },
    { label: '未記録', first: 'descending', once: ['伊藤', '青', '上田'], twice: ['青', '上田', '伊藤'] },
    { label: '勝率', first: 'descending', once: ['上田', '青', '伊藤'], twice: ['青', '上田', '伊藤'] },
    { label: '参加日数', first: 'descending', once: ['上田', '青', '伊藤'], twice: ['伊藤', '青', '上田'] },
    { label: '休み', first: 'descending', once: ['伊藤', '上田', '青'], twice: ['青', '上田', '伊藤'] },
  ])('「$label」は最初 $first で，押すたびに反転する', async ({ label, first, once, twice }) => {
    const second = first === 'ascending' ? 'descending' : 'ascending';
    renderView();

    await pressHeader(label);
    expect(shownNames()).toEqual(once);
    expect(sortedHeaders()).toEqual([[label, first]]);

    await pressHeader(label);
    expect(shownNames()).toEqual(twice);
    expect(sortedHeaders()).toEqual([[label, second]]);

    await pressHeader(label);
    expect(shownNames()).toEqual(once);
    expect(sortedHeaders()).toEqual([[label, first]]);
  });

  test('10 列すべての見出しに aria-sort が付き，並べ替えていない列は none', () => {
    renderView();
    const values = HEADER_LABELS.map((label) => header(label).getAttribute('aria-sort'));
    expect(values).toEqual(['ascending', ...Array(9).fill('none')]);
  });

  test('「選手名」は，別の列から移ると昇順，もう一度押すと降順', async () => {
    renderView();
    await pressHeader('勝率');
    await pressHeader('選手名');
    expect(shownNames()).toEqual(['青', '伊藤', '上田']);
    expect(sortedHeaders()).toEqual([['選手名', 'ascending']]);
    await pressHeader('選手名');
    expect(shownNames()).toEqual(['上田', '伊藤', '青']);
    expect(sortedHeaders()).toEqual([['選手名', 'descending']]);
  });
});

describe('StatisticsView: プルダウンと見出しの一致', () => {
  test('プルダウンで選ぶと，見出しも同じ列の昇順になる', async () => {
    render(<StatisticsView statistics={THREE} filter={defaultFilter} onFilterChange={vi.fn()} />);
    expect(shownSortOption()).toBe('名前順');
    expect(sortedHeaders()).toEqual([['選手名', 'ascending']]);

    await userEvent.selectOptions(screen.getByRole('combobox'), '級順');
    expect(shownNames()).toEqual(['伊藤', '上田', '青']);
    expect(sortedHeaders()).toEqual([['級', 'ascending']]);
  });

  test('見出しで昇順の級にすると，プルダウンも「級順」になる', async () => {
    render(<StatisticsView statistics={THREE} filter={defaultFilter} onFilterChange={vi.fn()} />);
    await pressHeader('級');
    expect(shownSortOption()).toBe('級順');
  });

  test('プルダウンに無い並び順のときは今の並び順の名前を出し，そこから元の項目を選び直せる', async () => {
    render(<StatisticsView statistics={THREE} filter={defaultFilter} onFilterChange={vi.fn()} />);

    await pressHeader('選手名');
    expect(shownSortOption()).toMatch(/^選手名.*降順/);
    await userEvent.selectOptions(screen.getByRole('combobox'), '名前順');
    expect(shownNames()).toEqual(['青', '伊藤', '上田']);
    expect(shownSortOption()).toBe('名前順');

    await pressHeader('勝率');
    expect(shownSortOption()).toMatch(/^勝率.*降順/);
    await pressHeader('勝率');
    expect(shownSortOption()).toMatch(/^勝率.*昇順/);
  });
});

describe('StatisticsView: 設定のソート順への追従', () => {
  const view = (props: Partial<React.ComponentProps<typeof StatisticsView>>) => (
    <StatisticsView statistics={THREE} filter={defaultFilter} onFilterChange={vi.fn()} {...props} />
  );

  test('並べ替えるまでは，後から届いた設定の先頭の項目に追従する', () => {
    const { rerender } = render(view({ sortOrder: ['name', 'rank', 'grade'] }));
    expect(shownNames()).toEqual(['青', '伊藤', '上田']);

    rerender(view({ sortOrder: ['rank', 'name', 'grade'] }));
    expect(shownNames()).toEqual(['伊藤', '上田', '青']);
    expect(sortedHeaders()).toEqual([['級', 'ascending']]);
    expect(shownSortOption()).toBe('級順');
  });

  test.each([
    ['見出し', () => pressHeader('勝率'), ['上田', '青', '伊藤']],
    ['プルダウン', () => userEvent.selectOptions(screen.getByRole('combobox'), '区分順'), ['上田', '青', '伊藤']],
  ])('%s で並べ替えた後に設定が届いても，上書きしない', async (_label, sortByUser, expected) => {
    const { rerender } = render(view({ sortOrder: ['name', 'rank', 'grade'] }));
    await sortByUser();
    const before = sortedHeaders();

    rerender(view({ sortOrder: ['rank', 'name', 'grade'] }));
    expect(shownNames()).toEqual(expected);
    expect(sortedHeaders()).toEqual(before);
  });

  test('読み込み中になっても，並び順と開いている詳細を保つ', async () => {
    const { rerender } = render(view({}));
    await pressHeader('勝率');
    await userEvent.click(getNameButton('青'));

    rerender(view({ loading: true }));
    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('統計データがありません')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '次の月' })).toBeEnabled();

    rerender(view({ statistics: [ITO, { ...AO, wins: 4, losses: 0, winRate: 100 }, { ...UEDA, winRate: 50, losses: 2 }] }));
    expect(sortedHeaders()).toEqual([['勝率', 'descending']]);
    expect(getNameButton('青')).toHaveAttribute('aria-expanded', 'true');
    expect(shownNames()).toEqual(['上田', '伊藤']);
    expect(screen.getAllByRole('heading', { name: '月別' })).toHaveLength(1);
  });
});

describe('StatisticsView: 勝率と月別の表示', () => {
  test('記録済みの対戦が無い選手の勝率は「-」，全敗の選手は「0%」', () => {
    const allLost = createPlayerStat({ playerId: 'z', playerName: '全敗', wins: 0, losses: 3, winRate: 0 });
    render(<StatisticsView statistics={[ITO, allLost]} filter={defaultFilter} onFilterChange={vi.fn()} />);
    expect(within(getPlayerRow('伊藤')).getAllByRole('cell')[7].textContent).toBe('-');
    expect(within(getPlayerRow('全敗')).getAllByRole('cell')[7].textContent).toBe('0%');
  });

  test('月別に，月・対戦・勝・負・勝率・参加日数・休みを新しい月から出す．記録済みの対戦が無い月・休みだけの月の勝率は「-」', async () => {
    const stat = createPlayerStat({
      monthlyStats: [
        { month: '2027-01', matchesPlayed: 2, wins: 0, losses: 0, winRate: 0, attendanceDays: 1, rests: 0 },
        { month: '2026-12', matchesPlayed: 4, wins: 2, losses: 1, winRate: 66.7, attendanceDays: 3, rests: 5 },
        { month: '2026-11', matchesPlayed: 0, wins: 0, losses: 0, winRate: 0, attendanceDays: 2, rests: 3 },
        { month: '2026-02', matchesPlayed: 1, wins: 0, losses: 1, winRate: 0, attendanceDays: 1, rests: 0 },
      ],
    });
    render(<StatisticsView statistics={[stat]} filter={defaultFilter} onFilterChange={vi.fn()} />);
    await userEvent.click(getNameButton('山田太郎'));

    const section = screen.getByRole('heading', { name: '月別' }).parentElement!;
    const rows = within(section)
      .getAllByRole('row')
      .map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ['月', '対戦', '勝', '負', '勝率', '参加日数', '休み'],
      ['2027年1月', '2', '0', '0', '-', '1', '0'],
      ['2026年12月', '4', '2', '1', '66.7%', '3', '5'],
      ['2026年11月', '0', '0', '0', '-', '2', '3'],
      ['2026年2月', '1', '0', '1', '0%', '1', '0'],
    ]);
  });
});

describe('StatisticsView: 月の操作', () => {
  test.each([
    ['前の月', { dateFrom: '2026-11-01', dateTo: '2026-11-30' }],
    ['次の月', { dateFrom: '2027-01-01', dateTo: '2027-01-31' }],
  ])('「%s」で，その月の 1 日〜末日が渡る', async (name, expected) => {
    const onFilterChange = vi.fn();
    render(
      <StatisticsView
        statistics={THREE}
        filter={{ dateFrom: '2026-12-01', dateTo: '2026-12-31' }}
        onFilterChange={onFilterChange}
      />,
    );
    expect(screen.getByText('2026年12月')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name }));
    expect(onFilterChange.mock.calls).toEqual([[expected]]);
  });
});

describe('StatisticsView: CSV 出力', () => {
  test('canExport でなければ押せない', () => {
    render(<StatisticsView statistics={THREE} filter={defaultFilter} onFilterChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'CSV 出力' })).toBeDisabled();
  });

  test('画面の並び順のまま，期間の付いた名前で保存する', async () => {
    downloadCsv.mockClear();
    render(
      <StatisticsView
        statistics={THREE}
        filter={{ dateFrom: '2026-12-01', dateTo: '2026-12-31' }}
        canExport
        onFilterChange={vi.fn()}
      />,
    );
    await pressHeader('対戦数');
    await userEvent.click(screen.getByRole('button', { name: 'CSV 出力' }));

    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const [fileName, csv] = downloadCsv.mock.calls[0];
    expect(fileName).toBe('統計_2026年12月.csv');
    const names = csv.split('\r\n').slice(1, -1).map((line) => line.split(',')[0]);
    expect(names).toEqual(['伊藤', '青', '上田']);
    expect(names).toEqual(shownNames());
  });
});

describe('StatisticsView: 成績と対戦表の切り替え', () => {
  const props = { statistics: THREE, filter: defaultFilter, onFilterChange: vi.fn() };
  const button = (name: string) => screen.getByRole('button', { name });

  test('既定は成績で，押したボタンの表示を親に伝える', async () => {
    const onViewModeChange = vi.fn();
    const { rerender } = render(<StatisticsView {...props} onViewModeChange={onViewModeChange} />);
    expect(button('成績')).toHaveAttribute('aria-pressed', 'true');
    expect(button('対戦表')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('region', { name: '対戦表' })).not.toBeInTheDocument();
    await userEvent.click(button('対戦表'));

    rerender(<StatisticsView {...props} viewMode="cross" onViewModeChange={onViewModeChange} />);
    expect(button('対戦表')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: '対戦表' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '勝率' })).not.toBeInTheDocument();
    await userEvent.click(button('成績'));
    expect(onViewModeChange.mock.calls).toEqual([['cross'], ['players']]);
  });

  test('成績で選んだ並び順は，対戦表の行と列にも効く', async () => {
    const { rerender } = render(<StatisticsView {...props} />);
    await pressHeader('対戦数');
    const order = shownNames();
    rerender(<StatisticsView {...props} viewMode="cross" />);
    expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(order);
    expect(screen.getAllByRole('columnheader').slice(1).map((h) => h.textContent)).toEqual(order);
  });

  test('対戦表でも，0 件・読み込み中は表を出さず，canExport でなければ CSV は押せない', () => {
    const { rerender } = render(<StatisticsView {...props} viewMode="cross" statistics={[]} />);
    expect(screen.getByText('統計データがありません')).toBeInTheDocument();
    rerender(<StatisticsView {...props} viewMode="cross" loading />);
    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(button('CSV 出力')).toBeDisabled();
  });
});

/** 仕様: 休みだけの選手は成績に出す（対戦数 0・勝率「-」）が，対戦表とその CSV には出さない */
describe('StatisticsView: 休みだけの選手', () => {
  const YASU = createPlayerStat({
    playerId: 'r', playerName: '安田', playerNameKana: 'いす', rank: 'D', matchesPlayed: 0, wins: 0, losses: 0, unrecorded: 0,
    winRate: 0, attendanceDays: 2, rests: 3, headToHead: [], gradeStats: [], monthlyStats: [],
  });
  const props = { filter: defaultFilter, canExport: true, onFilterChange: vi.fn() };
  const csvButton = () => screen.getByRole('button', { name: 'CSV 出力' });
  const exportedCsv = async () => {
    downloadCsv.mockClear();
    await userEvent.click(csvButton());
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    return downloadCsv.mock.calls[0][1];
  };

  test('成績の表と CSV には，対戦数 0・勝率なしで出す', async () => {
    render(<StatisticsView {...props} statistics={[...THREE, YASU]} />);
    const cells = within(getPlayerRow('安田')).getAllByRole('cell').map((td) => td.textContent);
    expect(cells).toEqual(['安田▼', 'D', '-', '0', '0', '0', '0', '-', '2', '3']);
    expect(await exportedCsv()).toContain('\r\n安田,D,,0,0,0,0,,2,3\r\n');
  });

  test('対戦表の行・列と CSV には出さない．未記録の対戦しか無い選手は出す', async () => {
    render(<StatisticsView {...props} viewMode="cross" statistics={[...THREE, YASU]} />);
    const expected = ['青', '伊藤', '上田'];
    expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(expected);
    expect(screen.getAllByRole('columnheader').slice(1).map((h) => h.textContent)).toEqual(expected);

    const csv = await exportedCsv();
    expect(csv.split('\r\n')[0]).toBe('\uFEFF選手名,青,伊藤,上田');
    expect(csv).not.toContain('安田');
  });

  test('休みだけの選手しかいなければ，対戦表は「統計データがありません」で CSV を押せず，成績は表を出して押せる', () => {
    const { rerender } = render(<StatisticsView {...props} viewMode="cross" statistics={[YASU]} />);
    expect(screen.getByText('統計データがありません')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(csvButton()).toBeDisabled();

    rerender(<StatisticsView {...props} viewMode="players" statistics={[YASU]} />);
    expect(getPlayerRow('安田')).toBeInTheDocument();
    expect(csvButton()).toBeEnabled();
  });
});
