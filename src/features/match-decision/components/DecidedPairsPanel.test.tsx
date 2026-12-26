import { describe, test, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { MATCH_HISTORY_LOAD_MESSAGES, MATCH_NO_MESSAGES } from '@/constants/messages';
import { PAIR_DRAG_TYPE, TEAM_MATCH_MESSAGES } from '@/constants/team-match';

import type { MatchPair, MatchPlayer } from '../utils/types';

import { DecidedPairsPanel } from './DecidedPairsPanel';

const p1: MatchPlayer = { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true };
const p2: MatchPlayer = { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true };
const p3: MatchPlayer = { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true };
const p4: MatchPlayer = { id: 'p4', name: '高橋美咲', rank: 'D', grade_option_id: null, name_kana: '', is_active: true };

const pairs: MatchPair[] = [
  { player1: p1, player2: p2, rankDiff: 1, note: '' },
  { player1: p3, player2: p4, rankDiff: 1, note: '' },
];

const defaultProps = {
  decidedPairs: [] as MatchPair[],
  lockedIndices: new Set<number>(),
  selection: null,
  restPlayer: null,
  referencePeriod: { type: 'all' as const },
  unmatchedCount: 4,
  reshuffleCount: 4,
  saving: false,
  error: null,
  onSetReferencePeriod: vi.fn(),
  onDecide: vi.fn(),
  onSelectPairPlayer: vi.fn(),
  onSwap: vi.fn(),
  onRemovePair: vi.fn(),
  onClearAllPairs: vi.fn(),
  onToggleLock: vi.fn(),
  onReplaceFromSidebar: vi.fn(),
  onSwapWithRest: vi.fn(),
  onReplaceRestFromSidebar: vi.fn(),
  onSetRestPlayer: vi.fn(),
  onToggleRestLock: vi.fn(),
  onSelectRestPlayer: vi.fn(),
  onSave: vi.fn(),
  restLocked: false,
  isOdd: false,
};

describe('DecidedPairsPanel', () => {
  // 仕様（SPEC_01「探索方式」）: 探索時間の上限は利用者に設定させない（Issue #390）
  test('設定セクションに参照期間だけがあり，探索時間は無い', () => {
    render(<DecidedPairsPanel {...defaultProps} />);

    const settings = screen.getByRole('heading', { name: '設定' }).closest('section') as HTMLElement;
    expect(within(settings).getByText(/参照期間/)).toBeInTheDocument();
    expect(screen.queryByText(/探索時間/)).not.toBeInTheDocument();
  });

  test('対戦を決めるボタンが表示される', () => {
    render(<DecidedPairsPanel {...defaultProps} />);

    expect(screen.getByText('対戦を決める')).toBeInTheDocument();
  });

  test('reshuffleCount < 2 のときボタンが無効', () => {
    render(<DecidedPairsPanel {...defaultProps} reshuffleCount={1} unmatchedCount={1} />);

    expect(screen.getByText('対戦を決める')).toBeDisabled();
  });

  test('対戦を決めるボタンをクリックすると onDecide が呼ばれる', async () => {
    const onDecide = vi.fn();
    render(<DecidedPairsPanel {...defaultProps} onDecide={onDecide} />);

    await userEvent.click(screen.getByText('対戦を決める'));
    expect(onDecide).toHaveBeenCalled();
  });

  test('ペアがあるとき対戦ペアセクションが表示される', () => {
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} />);

    expect(screen.getByText('対戦ペア（2組）')).toBeInTheDocument();
    expect(screen.getByText('確定・保存')).toBeInTheDocument();
  });

  test('ペアがないとき対戦ペアセクションは表示されない', () => {
    render(<DecidedPairsPanel {...defaultProps} />);

    expect(screen.queryByText(/対戦ペア/)).not.toBeInTheDocument();
    expect(screen.queryByText('確定・保存')).not.toBeInTheDocument();
  });

  test('エラーメッセージが表示される', () => {
    render(<DecidedPairsPanel {...defaultProps} error="テストエラー" />);

    expect(screen.getByText('テストエラー')).toBeInTheDocument();
  });

  test('保存中はボタンが無効', () => {
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} saving={true} />);

    expect(screen.getByText('保存中...')).toBeDisabled();
  });

  test('まだサーバーに届いていない操作がある間は「確定・保存」を押せない（Issue #257）', () => {
    const { rerender } = render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} unmatchedCount={0} hasPending />);
    expect(screen.getByRole('button', { name: '確定・保存' })).toBeDisabled();

    rerender(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} unmatchedCount={0} hasPending={false} />);
    expect(screen.getByRole('button', { name: '確定・保存' })).toBeEnabled();
  });

  test('休み選手が表示される', () => {
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} restPlayer={p1} isOdd={true} />);

    expect(screen.getByText(/休み/)).toBeInTheDocument();
  });

  test('休みの欄から掴んだ選手をペアの選手に落とすと，落とした先の選手と掴んだ選手の両方を渡す（Issue #257）', () => {
    const onSwapWithRest = vi.fn();
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} onSwapWithRest={onSwapWithRest} />);
    const target = pairs[0].player1;

    fireEvent.drop(screen.getByRole('button', { name: new RegExp(target.name) }), {
      dataTransfer: { getData: () => JSON.stringify({ playerId: 'dragged-rest', source: 'rest' }) },
    });

    // 掴んでいる間に他の人が休みを替えたときに，操作を捨てられるようにする
    expect(onSwapWithRest).toHaveBeenCalledWith(0, 'player1', target.id, 'dragged-rest');
  });

  // Issue #192: 「対戦を決める」画面の上部に日付と次に保存される試合番号を表示する
  describe('日付・試合番号バナー', () => {
    test('日付と「第N試合」が表示される', () => {
      render(<DecidedPairsPanel {...defaultProps} today="2026-04-01" nextMatchNo={3} />);

      expect(screen.getByText('2026-04-01')).toBeInTheDocument();
      expect(screen.getByText('第3試合')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    test('番号が未取得（null）のときは日付だけを表示する', () => {
      render(<DecidedPairsPanel {...defaultProps} today="2026-04-01" nextMatchNo={null} />);

      expect(screen.getByText('2026-04-01')).toBeInTheDocument();
      expect(screen.queryByText(/第\d+試合/)).not.toBeInTheDocument();
    });

    test('番号の取得に失敗したら日付バナー内に alert でエラーを表示し，番号は出さない', () => {
      render(
        <DecidedPairsPanel
          {...defaultProps}
          today="2026-04-01"
          nextMatchNo={null}
          matchNoError={MATCH_NO_MESSAGES.fetchFailed}
        />,
      );

      // ユーザー判断: 対戦を決める画面では保存時に番号を取り直すため，再読み込みではなく保存できることを伝える
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(MATCH_NO_MESSAGES.fetchFailedAssignOnSave);
      expect(alert).not.toHaveTextContent(MATCH_NO_MESSAGES.fetchFailed);
      const banner = screen.getByText('2026-04-01').parentElement as HTMLElement;
      expect(within(banner).getByRole('alert')).toBe(alert);
      expect(screen.queryByText(/第\d+試合/)).not.toBeInTheDocument();
    });

    // 仕様（Issue #224）: 今日が未確定（null．サーバー描画中）の間は日付・試合番号を出さない
    test('今日が未確定（null）のときは日付も試合番号も表示しない', () => {
      render(<DecidedPairsPanel {...defaultProps} today={null} nextMatchNo={3} />);

      expect(screen.queryByText(/\d{4}-\d{2}-\d{2}/)).not.toBeInTheDocument();
      expect(screen.queryByText(/第\d+試合/)).not.toBeInTheDocument();
    });

    test('matchNoError が null なら alert を出さない', () => {
      render(
        <DecidedPairsPanel {...defaultProps} today="2026-04-01" nextMatchNo={2} matchNoError={null} />,
      );

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });
});

// Issue #207: 団体戦（団体戦のペアは団体戦の枠にだけ出す・ペアのドラッグ＆ドロップで出し入れ）
describe('DecidedPairsPanel の団体戦', () => {
  const p5: MatchPlayer = { id: 'p5', name: '田中健太', rank: 'E', grade_option_id: null, name_kana: '', is_active: true };
  const p6: MatchPlayer = { id: 'p6', name: '伊藤真央', rank: 'F', grade_option_id: null, name_kana: '', is_active: true };
  const G1 = { id: 'g1', team1Name: '東京', team2Name: '大阪' };
  const G2 = { id: 'g2', team1Name: '京都', team2Name: '奈良' };

  /** 0: 個人戦，1: 団体戦 g1，2: 団体戦 g2 */
  const teamPairs: MatchPair[] = [
    { player1: p1, player2: p2, rankDiff: 1, note: '' },
    { player1: p3, player2: p4, rankDiff: 1, note: '', teamGroupId: 'g1' },
    { player1: p5, player2: p6, rankDiff: 1, note: '', teamGroupId: 'g2' },
  ];

  function teamProps(overrides: Record<string, unknown> = {}) {
    return {
      ...defaultProps,
      decidedPairs: teamPairs,
      teamGroups: [G1, G2],
      onCreateTeamGroup: vi.fn(),
      onDissolveTeamGroup: vi.fn(),
      onSwapPairSides: vi.fn(),
      onAddPairsToTeamGroup: vi.fn(),
      onRemovePairFromTeamGroup: vi.fn(),
      ...overrides,
    };
  }

  /** ペアのドラッグの dataTransfer（dragover では types で判定し，drop では getData で添字を読む） */
  function pairDataTransfer(index: number) {
    return {
      types: [PAIR_DRAG_TYPE],
      getData: (type: string) => (type === PAIR_DRAG_TYPE ? String(index) : ''),
      setData: vi.fn(),
      setDragImage: vi.fn(),
      effectAllowed: '',
      dropEffect: '',
    };
  }

  /** 選手のドラッグの dataTransfer */
  function playerDataTransfer() {
    return {
      types: ['text/plain'],
      getData: () => JSON.stringify({ playerId: 'p1', source: 'pair', pairIndex: 0, position: 'player1' }),
      setData: vi.fn(),
      effectAllowed: '',
      dropEffect: '',
    };
  }

  /** index のペアのカードの取っ手 */
  function handleOf(playerName: string) {
    const card = screen.getByText(playerName).closest('[data-pair-card]') as HTMLElement;
    return within(card).getByLabelText('ペアを移動する取っ手');
  }

  test('団体戦のペアは団体戦の枠にだけ出し，個人戦の一覧には出さない（同じペアを 2 か所に出さない）', () => {
    render(<DecidedPairsPanel {...teamProps()} />);

    expect(screen.getAllByText('佐藤一郎')).toHaveLength(1);
    expect(screen.getAllByText('田中健太')).toHaveLength(1);
    expect(screen.getAllByText('山田太郎')).toHaveLength(1);
    expect(screen.getByText('個人戦（1組）')).toBeInTheDocument();
    expect(screen.getByText(/東京（左） vs 大阪（右）/)).toBeInTheDocument();
  });

  test('団体戦の人数はペア数で決まる（1 組なら 1対1）', () => {
    render(<DecidedPairsPanel {...teamProps()} />);
    expect(screen.getAllByText('（1対1）')).toHaveLength(2);
  });

  test('団体戦ごとに「ペアを追加」「団体戦を解除」，各ペアに「左右を入れ替え」「団体戦から外す」がある', async () => {
    const props = teamProps();
    render(<DecidedPairsPanel {...props} />);

    expect(screen.getAllByRole('button', { name: 'ペアを追加' })).toHaveLength(2);
    await userEvent.click(screen.getAllByRole('button', { name: '団体戦を解除' })[0]);
    expect(props.onDissolveTeamGroup).toHaveBeenCalledWith('g1');

    const swapButtons = screen.getAllByRole('button', { name: '左右を入れ替え' });
    expect(swapButtons).toHaveLength(2);
    await userEvent.click(swapButtons[0]);
    expect(props.onSwapPairSides).toHaveBeenCalledWith(1);

    await userEvent.click(screen.getAllByRole('button', { name: '団体戦から外す' })[1]);
    expect(props.onRemovePairFromTeamGroup).toHaveBeenCalledWith(2);
  });

  test('「ペアを追加」で個人戦のペアを選んで団体戦に加える．未選択ならエラー', async () => {
    const props = teamProps();
    render(<DecidedPairsPanel {...props} />);

    await userEvent.click(screen.getAllByRole('button', { name: 'ペアを追加' })[0]);
    await userEvent.click(screen.getByRole('button', { name: '追加する' }));
    expect(screen.getByRole('alert')).toHaveTextContent(TEAM_MATCH_MESSAGES.noPairs);
    expect(props.onAddPairsToTeamGroup).not.toHaveBeenCalled();

    // 選べるのは個人戦のペアだけ
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(1);
    await userEvent.click(checkboxes[0]);
    await userEvent.click(screen.getByRole('button', { name: '追加する' }));
    expect(props.onAddPairsToTeamGroup).toHaveBeenCalledWith('g1', [0]);
  });

  test('「団体戦を作る」で 1 組からまとめられる．チーム名が空ならエラー', async () => {
    const props = teamProps({ teamGroups: [], decidedPairs: pairs });
    render(<DecidedPairsPanel {...props} />);

    await userEvent.click(screen.getByRole('button', { name: '団体戦を作る' }));
    await userEvent.click(screen.getAllByRole('checkbox')[1]);
    await userEvent.clear(screen.getByLabelText('チームA の名前'));
    await userEvent.click(screen.getByRole('button', { name: '団体戦にまとめる' }));
    expect(screen.getByRole('alert')).toHaveTextContent(TEAM_MATCH_MESSAGES.invalidTeamName);
    expect(props.onCreateTeamGroup).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText('チームA の名前'), ' 東京 ');
    await userEvent.click(screen.getByRole('button', { name: '団体戦にまとめる' }));
    expect(props.onCreateTeamGroup).toHaveBeenCalledWith([1], '東京', 'チームB');
  });

  test('個人戦のペアを取っ手でドラッグして団体戦の枠に落とすと，その団体戦に加わる', () => {
    const props = teamProps();
    render(<DecidedPairsPanel {...props} />);

    const dt = pairDataTransfer(0);
    fireEvent.dragStart(handleOf('山田太郎'), { dataTransfer: dt });
    const target = screen.getByText(/東京（左） vs 大阪（右）/);
    expect(fireEvent.dragOver(target, { dataTransfer: dt })).toBe(false);
    fireEvent.drop(target, { dataTransfer: dt });

    expect(props.onAddPairsToTeamGroup).toHaveBeenCalledWith('g1', [0]);
  });

  test('ドラッグ中に他の人の操作で前のペアが消えても，掴んだペアが団体戦に加わる（Issue #257）', () => {
    const props = teamProps();
    const { rerender } = render(<DecidedPairsPanel {...props} />);

    const dt = pairDataTransfer(1);
    fireEvent.dragStart(handleOf('佐藤一郎'), { dataTransfer: dt });
    rerender(<DecidedPairsPanel {...props} decidedPairs={teamPairs.slice(1)} />);
    const target = screen.getByText(/京都（左） vs 奈良（右）/);
    fireEvent.dragOver(target, { dataTransfer: dt });
    fireEvent.drop(target, { dataTransfer: dt });

    expect(props.onAddPairsToTeamGroup).toHaveBeenCalledWith('g2', [0]);
  });

  test('団体戦にまとめるペアを選んでいる間に前のペアが消えても，選んだペアがまとまる（Issue #257）', async () => {
    const props = teamProps({ teamGroups: [], decidedPairs: pairs });
    const { rerender } = render(<DecidedPairsPanel {...props} />);

    await userEvent.click(screen.getByRole('button', { name: '団体戦を作る' }));
    await userEvent.click(screen.getAllByRole('checkbox')[1]);
    rerender(<DecidedPairsPanel {...props} decidedPairs={pairs.slice(1)} />);
    await userEvent.click(screen.getByRole('button', { name: '団体戦にまとめる' }));

    expect(props.onCreateTeamGroup).toHaveBeenCalledWith([0], 'チームA', 'チームB');
  });

  test('団体戦のペアを別の団体戦の枠に落とすと移る', () => {
    const props = teamProps();
    render(<DecidedPairsPanel {...props} />);

    const dt = pairDataTransfer(1);
    fireEvent.dragStart(handleOf('佐藤一郎'), { dataTransfer: dt });
    const target = screen.getByText(/京都（左） vs 奈良（右）/);
    fireEvent.dragOver(target, { dataTransfer: dt });
    fireEvent.drop(target, { dataTransfer: dt });

    expect(props.onAddPairsToTeamGroup).toHaveBeenCalledWith('g2', [1]);
  });

  test('団体戦のペアを自分の団体戦の枠に落としても何も起きない', () => {
    const props = teamProps();
    render(<DecidedPairsPanel {...props} />);

    const dt = pairDataTransfer(1);
    fireEvent.dragStart(handleOf('佐藤一郎'), { dataTransfer: dt });
    const target = screen.getByText(/東京（左） vs 大阪（右）/);
    expect(fireEvent.dragOver(target, { dataTransfer: dt })).toBe(true);
    fireEvent.drop(target, { dataTransfer: dt });

    expect(props.onAddPairsToTeamGroup).not.toHaveBeenCalled();
  });

  test('団体戦のペアを個人戦の一覧に落とすと団体戦から外れる', () => {
    const props = teamProps();
    render(<DecidedPairsPanel {...props} />);

    const dt = pairDataTransfer(2);
    fireEvent.dragStart(handleOf('田中健太'), { dataTransfer: dt });
    const target = screen.getByText('個人戦（1組）');
    expect(fireEvent.dragOver(target, { dataTransfer: dt })).toBe(false);
    fireEvent.drop(target, { dataTransfer: dt });

    expect(props.onRemovePairFromTeamGroup).toHaveBeenCalledWith(2);
  });

  test('個人戦のペアは個人戦の一覧に落とせない', () => {
    const props = teamProps();
    render(<DecidedPairsPanel {...props} />);

    const dt = pairDataTransfer(0);
    fireEvent.dragStart(handleOf('山田太郎'), { dataTransfer: dt });
    const target = screen.getByText('個人戦（1組）');
    expect(fireEvent.dragOver(target, { dataTransfer: dt })).toBe(true);
    fireEvent.drop(target, { dataTransfer: dt });

    expect(props.onRemovePairFromTeamGroup).not.toHaveBeenCalled();
    expect(props.onAddPairsToTeamGroup).not.toHaveBeenCalled();
  });

  test('保存中はペアの取っ手を出さない', () => {
    render(<DecidedPairsPanel {...teamProps({ saving: true })} />);
    expect(screen.queryByLabelText('ペアを移動する取っ手')).not.toBeInTheDocument();
  });

  test('団体戦の操作を渡さないときは取っ手も団体戦の欄も出さない（従来の個人戦のみの表示）', () => {
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} />);
    expect(screen.queryByLabelText('ペアを移動する取っ手')).not.toBeInTheDocument();
    expect(screen.queryByText('団体戦')).not.toBeInTheDocument();
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('佐藤一郎')).toBeInTheDocument();
  });

  test('選手のカードはペアのドラッグでは入れ替え先にならない（preventDefault しない）', () => {
    render(<DecidedPairsPanel {...teamProps()} />);

    const dt = pairDataTransfer(0);
    fireEvent.dragStart(handleOf('山田太郎'), { dataTransfer: dt });
    const playerCard = screen.getByRole('button', { name: /鈴木花子/ });
    expect(fireEvent.dragOver(playerCard, { dataTransfer: dt })).toBe(true);
  });

  test('選手のドラッグは従来どおり選手のカードで受け取る', () => {
    const props = teamProps();
    render(<DecidedPairsPanel {...props} />);

    const playerCard = screen.getByRole('button', { name: /佐藤一郎/ });
    const dt = playerDataTransfer();
    expect(fireEvent.dragOver(playerCard, { dataTransfer: dt })).toBe(false);
    fireEvent.drop(playerCard, { dataTransfer: dt });
    // 掴んだ選手の ID も渡す（掴んでいる間に添字がずれても別の選手に当たらないように）
    expect(props.onSwap).toHaveBeenCalledWith(0, 'player1', 'p3', 'p1');
    expect(props.onAddPairsToTeamGroup).not.toHaveBeenCalled();
  });
});

// 仕様（Issue #238）: 「確定・保存」の確認ダイアログに保存先の日付と試合番号を出す．
// 番号の取得中・日付の未確定は「保存」を押せない．番号の取得失敗は保存時に割り当てるため押せる
describe('DecidedPairsPanel の保存の確認ダイアログ', () => {
  const saveProps = { ...defaultProps, decidedPairs: pairs, unmatchedCount: 0 };

  async function openDialog() {
    await userEvent.click(screen.getByRole('button', { name: '確定・保存' }));
    return screen.getByRole('dialog');
  }

  test('日付と番号が決まっていれば「YYYY-MM-DD 第N試合として対戦データを保存しますか？」を出し，保存できる', async () => {
    const onSave = vi.fn();
    render(<DecidedPairsPanel {...saveProps} today="2026-12-16" nextMatchNo={3} onSave={onSave} />);

    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('2026-12-16 第3試合として対戦データを保存しますか？');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();

    const save = within(dialog).getByRole('button', { name: '保存' });
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  test('番号の取得中は「…の対戦として保存します（試合番号を取得中…）」で，保存を押せない', async () => {
    const onSave = vi.fn();
    render(
      <DecidedPairsPanel {...saveProps} today="2026-12-16" nextMatchNo={null} matchNoError={null} onSave={onSave} />,
    );

    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('2026-12-16の対戦として保存します（試合番号を取得中…）');
    expect(dialog).not.toHaveTextContent(/第\d+試合/);

    const save = within(dialog).getByRole('button', { name: '保存' });
    expect(save).toBeDisabled();
    await userEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
    // キャンセルは押せる
    expect(within(dialog).getByRole('button', { name: 'キャンセル' })).toBeEnabled();
  });

  test('番号の取得に失敗したら「試合番号を取得できませんでした（保存時に次の番号を割り当てます）」を出し，保存は押せる', async () => {
    const onSave = vi.fn();
    render(
      <DecidedPairsPanel
        {...saveProps}
        today="2026-12-16"
        nextMatchNo={null}
        matchNoError={MATCH_NO_MESSAGES.fetchFailed}
        onSave={onSave}
      />,
    );

    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('2026-12-16');
    expect(within(dialog).getByText(MATCH_NO_MESSAGES.fetchFailedAssignOnSave)).toBeInTheDocument();
    expect(MATCH_NO_MESSAGES.fetchFailedAssignOnSave).toBe(
      '試合番号を取得できませんでした（保存時に次の番号を割り当てます）',
    );
    expect(dialog).not.toHaveTextContent(/第\d+試合/);
    expect(dialog).not.toHaveTextContent('取得中');

    const save = within(dialog).getByRole('button', { name: '保存' });
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  test('日付が未確定（null）なら「日付を確認しています…」で，保存を押せない', async () => {
    const onSave = vi.fn();
    render(<DecidedPairsPanel {...saveProps} today={null} nextMatchNo={3} onSave={onSave} />);

    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('日付を確認しています…');
    expect(dialog).not.toHaveTextContent(/\d{4}-\d{2}-\d{2}/);
    expect(dialog).not.toHaveTextContent(/第\d+試合/);

    const save = within(dialog).getByRole('button', { name: '保存' });
    expect(save).toBeDisabled();
    await userEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });

  test('日付が未確定なら番号の取得に失敗していても保存を押せない', async () => {
    render(
      <DecidedPairsPanel {...saveProps} today={null} nextMatchNo={null} matchNoError={MATCH_NO_MESSAGES.fetchFailed} />,
    );

    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('日付を確認しています…');
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeDisabled();
  });

  test('開いたまま日付・番号が変わると，ダイアログの表示と保存の可否が新しい値に変わる', async () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <DecidedPairsPanel {...saveProps} today="2026-12-15" nextMatchNo={8} onSave={onSave} />,
    );
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('2026-12-15 第8試合として対戦データを保存しますか？');

    // 日付が変わった直後（翌日の番号を取得中）
    rerender(<DecidedPairsPanel {...saveProps} today="2026-12-16" nextMatchNo={null} onSave={onSave} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('2026-12-16の対戦として保存します（試合番号を取得中…）');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('2026-12-15');
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: '保存' })).toBeDisabled();

    // 翌日の番号が届いた
    rerender(<DecidedPairsPanel {...saveProps} today="2026-12-16" nextMatchNo={1} onSave={onSave} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('2026-12-16 第1試合として対戦データを保存しますか？');
    const save = within(screen.getByRole('dialog')).getByRole('button', { name: '保存' });
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  test('キャンセルで閉じ，onSave は呼ばれない', async () => {
    const onSave = vi.fn();
    render(<DecidedPairsPanel {...saveProps} today="2026-12-16" nextMatchNo={3} onSave={onSave} />);

    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));

    expect(onSave).not.toHaveBeenCalled();
    expect(dialog).not.toHaveAttribute('open');
  });
});

describe('DecidedPairsPanel の参加者の不足・履歴の取得の失敗', () => {
  const decide = () => screen.getByRole('button', { name: '対戦を決める' });
  const load = { ready: true, failed: false, retrying: false, onRetry: vi.fn() };

  test.each([
    [0, true],
    [1, true],
    [2, false],
  ])('参加者が %i 人のとき「2 人以上選んでください」を出すか: %s', (participantCount, shown) => {
    render(
      <DecidedPairsPanel
        {...defaultProps}
        participantCount={participantCount}
        unmatchedCount={participantCount}
        reshuffleCount={participantCount}
      />,
    );
    expect(screen.queryByText('参加者を 2 人以上選んでください') !== null).toBe(shown);
    if (shown) expect(decide()).toBeDisabled();
    else expect(decide()).toBeEnabled();
  });

  test('履歴を 1 度も取得できていなければ，警告を出して「対戦を決める」を押せない．手動のペアの操作・再試行はできる', async () => {
    const onRetry = vi.fn();
    const onRemovePair = vi.fn();
    render(
      <DecidedPairsPanel
        {...defaultProps}
        decidedPairs={pairs}
        onRemovePair={onRemovePair}
        historyLoad={{ ...load, ready: false, failed: true, onRetry }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(MATCH_HISTORY_LOAD_MESSAGES.loadFailed);
    expect(decide()).toBeDisabled();
    await userEvent.click(screen.getAllByLabelText('ペアを解除')[0]);
    expect(onRemovePair).toHaveBeenCalledWith(0);
    await userEvent.click(screen.getByRole('button', { name: '再試行' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('取り直しの失敗では警告だけ出し，前回の履歴で決められる', () => {
    render(<DecidedPairsPanel {...defaultProps} historyLoad={{ ...load, failed: true }} />);
    expect(screen.getByRole('alert')).toHaveTextContent(MATCH_HISTORY_LOAD_MESSAGES.refreshFailed);
    expect(decide()).toBeEnabled();
  });

  test('保存後の履歴を取り直せるまでは「対戦を決める」を押せない．警告は失敗したときだけ出す（Issue #339）', () => {
    const { rerender } = render(<DecidedPairsPanel {...defaultProps} historyLoad={{ ...load, outdated: true }} />);
    expect(decide()).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    rerender(<DecidedPairsPanel {...defaultProps} historyLoad={{ ...load, outdated: true, failed: true }} />);
    expect(decide()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(MATCH_HISTORY_LOAD_MESSAGES.reloadAfterSaveFailed);

    rerender(<DecidedPairsPanel {...defaultProps} historyLoad={{ ...load, outdated: false }} />);
    expect(decide()).toBeEnabled();
  });

  test('保存中は「対戦を決める」を押せない（Issue #339）', () => {
    const { rerender } = render(<DecidedPairsPanel {...defaultProps} historyLoad={load} saving />);
    expect(decide()).toBeDisabled();
    rerender(<DecidedPairsPanel {...defaultProps} historyLoad={load} />);
    expect(decide()).toBeEnabled();
  });

  test('「確定・保存」の確認を開いたことを伝える', async () => {
    const onOpenSaveConfirm = vi.fn();
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} unmatchedCount={0} onOpenSaveConfirm={onOpenSaveConfirm} />);
    expect(onOpenSaveConfirm).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '確定・保存' }));
    expect(onOpenSaveConfirm).toHaveBeenCalledTimes(1);
  });
});

// 仕様（Issue #354）: 「対戦を決める」を押してから結果が出るまでは「決定中...」にし，決め直しと保存を押せなくする
describe('DecidedPairsPanel の「決定中...」', () => {
  const props = { ...defaultProps, decidedPairs: pairs, unmatchedCount: 0, today: '2026-12-24', nextMatchNo: 3 };

  test('ボタンが「決定中...」になり，決め直しも保存も押せない．終わったら元に戻る', async () => {
    const onDecide = vi.fn();
    const { rerender } = render(<DecidedPairsPanel {...props} onDecide={onDecide} deciding />);
    const deciding = screen.getByRole('button', { name: '決定中...' });
    expect(deciding).toBeDisabled();
    expect(deciding).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button', { name: '対戦を決める' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '確定・保存' })).toBeDisabled();
    await userEvent.click(deciding);
    expect(onDecide).not.toHaveBeenCalled();

    rerender(<DecidedPairsPanel {...props} onDecide={onDecide} />);
    expect(screen.getByRole('button', { name: '対戦を決める' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '決定中...' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '確定・保存' })).toBeEnabled();
  });

  test('確認ダイアログを開いたまま結果待ちになったら，ダイアログの「保存」も押せない', async () => {
    const onSave = vi.fn();
    const { rerender } = render(<DecidedPairsPanel {...props} onSave={onSave} />);
    await userEvent.click(screen.getByRole('button', { name: '確定・保存' }));
    const save = () => within(screen.getByRole('dialog')).getByRole('button', { name: '保存' });
    expect(save()).toBeEnabled();

    rerender(<DecidedPairsPanel {...props} onSave={onSave} deciding />);
    expect(save()).toBeDisabled();
    await userEvent.click(save());
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('DecidedPairsPanel の「組み合わせをコピー」', () => {
  const copyButton = () => screen.queryByRole('button', { name: '組み合わせをコピー' });

  test('ペアが 1 組も無ければ出さず，1 組でもあれば出す', () => {
    const { rerender } = render(<DecidedPairsPanel {...defaultProps} />);
    expect(copyButton()).not.toBeInTheDocument();

    rerender(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs.slice(0, 1)} />);
    expect(copyButton()).toBeInTheDocument();
  });

  test('画面の内容を文章にしてコピーし，下書きの操作・保存は呼ばない．希望・級差・固定・備考は入れない', async () => {
    const user = userEvent.setup();
    const handlers = Object.fromEntries(
      Object.entries(defaultProps).flatMap(([key, value]) => (typeof value === 'function' ? [[key, vi.fn()]] : [])),
    );
    const onOpenSaveConfirm = vi.fn();
    const rest: MatchPlayer = { ...p1, id: 'p5', name: '休人' };
    const unmatched: MatchPlayer[] = ['未1', '未2'].map((name) => ({ ...p1, id: name, name }));
    render(
      <DecidedPairsPanel
        {...defaultProps}
        {...handlers}
        onOpenSaveConfirm={onOpenSaveConfirm}
        decidedPairs={[
          { player1: p1, player2: p2, rankDiff: 1, note: '内緒の備考' },
          { player1: p3, player2: p4, rankDiff: 1, note: '', teamGroupId: 'g1' },
        ]}
        lockedIndices={new Set([0])}
        preferences={new Map([['p1', 'stronger']])}
        teamGroups={[{ id: 'g1', team1Name: '東', team2Name: '西' }]}
        restPlayer={rest}
        isOdd
        unmatchedCount={2}
        unmatchedPlayers={unmatched}
        today="2026-12-25"
        nextMatchNo={3}
      />,
    );

    await user.click(copyButton()!);

    expect(await screen.findByText('コピーしました')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(
      [
        '2026年12月25日(金) 第3試合',
        '',
        '【団体戦】東 vs 西',
        '佐藤一郎 - 高橋美咲',
        '',
        '【個人戦】',
        '山田太郎 - 鈴木花子',
        '',
        '休み: 休人',
        '未対戦: 未1、未2',
      ].join('\n'),
    );
    for (const handler of [...Object.values(handlers), onOpenSaveConfirm]) expect(handler).not.toHaveBeenCalled();
  });

  test('日付・試合番号がまだ無くても，組み合わせだけをコピーできる', async () => {
    const user = userEvent.setup();
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} today={null} nextMatchNo={null} />);
    await user.click(copyButton()!);
    expect(await screen.findByText('コピーしました')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe('山田太郎 - 鈴木花子\n佐藤一郎 - 高橋美咲');
  });
});

describe('DecidedPairsPanel の大きな表示', () => {
  const openButton = () => screen.getByRole('button', { name: '大きく表示' });

  test('ペアが無ければ「大きく表示」を出さず，1 組でもあれば未対戦が残っていても出す', () => {
    const { rerender } = render(<DecidedPairsPanel {...defaultProps} />);
    expect(screen.queryByRole('button', { name: '大きく表示' })).not.toBeInTheDocument();

    rerender(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs.slice(0, 1)} unmatchedCount={2} />);
    expect(openButton()).toBeEnabled();
  });

  test('開いて閉じても，下書きの操作も保存も呼ばない', async () => {
    const user = userEvent.setup();
    const handlers = Object.fromEntries(
      Object.keys(defaultProps)
        .filter((name) => name.startsWith('on'))
        .map((name) => [name, vi.fn()]),
    );
    render(<DecidedPairsPanel {...defaultProps} {...handlers} decidedPairs={pairs} />);

    await user.click(openButton());
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '閉じる' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(Object.keys(handlers)).toContain('onSave');
    for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled();
  });

  test('日付・試合番号・休み・未対戦を出し，希望・級差・固定・備考は出さない', async () => {
    const user = userEvent.setup();
    render(
      <DecidedPairsPanel
        {...defaultProps}
        decidedPairs={[{ ...pairs[0], rankDiff: 4, note: '内緒の備考' }]}
        lockedIndices={new Set([0])}
        preferences={new Map([['p1', 'stronger']])}
        onSetPreference={vi.fn()}
        restPlayer={p3}
        unmatchedPlayers={[p4]}
        today="2026-12-25"
        nextMatchNo={2}
      />,
    );

    await user.click(openButton());

    const dialog = screen.getByRole('dialog', { name: '2026年12月25日(金) 第2試合' });
    const content = [...dialog.querySelectorAll('h2, h3, li, p')].map((el) => el.textContent);
    expect(content).toEqual(['2026年12月25日(金) 第2試合', '山田太郎-鈴木花子', '休み: 佐藤一郎', '未対戦: 高橋美咲']);
    // 見出し・ペア・休みの行とボタンのほかに，何も出していない
    const buttons = within(dialog).getAllByRole('button').map((el) => el.textContent);
    expect(dialog.textContent).toBe([content[0], ...buttons, ...content.slice(1)].join(''));
  });

  test('開いている間に組み合わせが変わると表示も変わり，ペアが無くなると閉じ，戻っても勝手に開かない', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} />);
    await user.click(openButton());
    const items = () => within(screen.getByRole('dialog')).getAllByRole('listitem').map((el) => el.textContent);
    expect(items()).toEqual(['山田太郎-鈴木花子', '佐藤一郎-高橋美咲']);

    const swapped: MatchPair[] = [{ player1: p1, player2: p3, rankDiff: 2, note: '' }];
    rerender(<DecidedPairsPanel {...defaultProps} decidedPairs={swapped} />);
    expect(items()).toEqual(['山田太郎-佐藤一郎']);

    rerender(<DecidedPairsPanel {...defaultProps} decidedPairs={[]} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    rerender(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} />);
    expect(openButton()).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
