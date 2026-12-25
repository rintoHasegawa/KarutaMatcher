import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';

import type { MatchEditData, TeamMatch } from '../utils/types';

import { TeamMatchEditPanel } from './TeamMatchEditPanel';

const NAMES: Record<string, string> = {
  a: '山田', b: '鈴木', c: '佐藤', d: '高橋', e: '田中', f: '伊藤',
};

function match(id: string, p1: string, p2: string, overrides: Partial<MatchEditData> = {}): MatchEditData {
  return {
    id,
    match_no: 1,
    player1_id: p1,
    player2_id: p2,
    player1_rank: 'C',
    player2_rank: 'C',
    winner_id: null,
    card_diff: null,
    note: '',
    team_match_id: null,
    player1: null,
    player2: null,
    ...overrides,
  };
}

const TEAM: TeamMatch = { id: 't1', date: '2026-04-01', team1_name: '東京', team2_name: '大阪', created_at: '' };
const OTHER_DAY_TEAM: TeamMatch = { id: 't9', date: '2026-04-01', team1_name: '京都', team2_name: '奈良', created_at: '' };

function setup(overrides: Partial<React.ComponentProps<typeof TeamMatchEditPanel>> = {}) {
  const props = {
    matches: [
      match('m1', 'a', 'b', { team_match_id: 't1', winner_id: 'a' }),
      match('m2', 'c', 'd', { team_match_id: 't1', winner_id: 'd' }),
      match('m3', 'e', 'f'),
    ],
    teamMatches: [TEAM, OTHER_DAY_TEAM],
    playerName: (id: string) => NAMES[id] ?? id,
    busy: false,
    error: null,
    disabledReason: null,
    onCreate: vi.fn(async () => true),
    onUpdate: vi.fn(async () => true),
    onDissolve: vi.fn(async () => true),
    onSwapSides: vi.fn(async () => true),
    ...overrides,
  };
  render(<TeamMatchEditPanel {...props} />);
  return props;
}

describe('TeamMatchEditPanel', () => {
  test('この試合のペアが入っている団体戦だけを，チーム名・人数・全体の勝敗付きで出す', () => {
    setup();
    expect(screen.getByText('東京 vs 大阪')).toBeInTheDocument();
    expect(screen.getByText('（2対2）')).toBeInTheDocument();
    expect(screen.getByText('1勝1敗で引き分け')).toBeInTheDocument();
    expect(screen.queryByText(/京都/)).not.toBeInTheDocument();
  });

  test('団体戦が無ければその旨を出す', () => {
    setup({ matches: [match('m3', 'e', 'f')] });
    expect(screen.getByText(/この試合に団体戦はありません/)).toBeInTheDocument();
  });

  test('「団体戦から外す」で残りがあれば残りのペアで onUpdate', async () => {
    const props = setup();
    await userEvent.click(screen.getAllByRole('button', { name: '団体戦から外す' })[0]);
    expect(props.onUpdate).toHaveBeenCalledWith('t1', { team1Name: '東京', team2Name: '大阪', matchIds: ['m2'] });
    expect(props.onDissolve).not.toHaveBeenCalled();
  });

  test('最後の 1 組を外すと団体戦ごと解除（onDissolve）', async () => {
    const props = setup({ matches: [match('m1', 'a', 'b', { team_match_id: 't1' }), match('m3', 'e', 'f')] });
    await userEvent.click(screen.getByRole('button', { name: '団体戦から外す' }));
    expect(props.onDissolve).toHaveBeenCalledWith('t1');
    expect(props.onUpdate).not.toHaveBeenCalled();
  });

  test('「左右を入れ替え」でそのペアを onSwapSides に渡す', async () => {
    const props = setup();
    await userEvent.click(screen.getAllByRole('button', { name: '左右を入れ替え' })[1]);
    expect(props.onSwapSides).toHaveBeenCalledWith(expect.objectContaining({ id: 'm2' }));
  });

  test('「ペアを追加」で個人戦のペアを選び，今のペア＋選んだペアで onUpdate', async () => {
    const props = setup();
    await userEvent.click(screen.getByRole('button', { name: 'ペアを追加' }));
    // 選べるのは個人戦のペアだけ
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(1);
    expect(screen.getByLabelText('田中 vs 伊藤')).toBeInTheDocument();
    await userEvent.click(checkboxes[0]);
    await userEvent.click(screen.getByRole('button', { name: '追加する' }));
    expect(props.onUpdate).toHaveBeenCalledWith('t1', {
      team1Name: '東京',
      team2Name: '大阪',
      matchIds: ['m1', 'm2', 'm3'],
    });
  });

  test('「ペアを追加」で何も選ばずに追加すると noPairs のエラー', async () => {
    const props = setup();
    await userEvent.click(screen.getByRole('button', { name: 'ペアを追加' }));
    await userEvent.click(screen.getByRole('button', { name: '追加する' }));
    expect(screen.getByRole('alert')).toHaveTextContent(TEAM_MATCH_MESSAGES.noPairs);
    expect(props.onUpdate).not.toHaveBeenCalled();
  });

  test('個人戦のペアが無ければ「ペアを追加」「団体戦を作る」は押せない', () => {
    setup({ matches: [match('m1', 'a', 'b', { team_match_id: 't1' })] });
    expect(screen.getByRole('button', { name: 'ペアを追加' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '団体戦を作る' })).toBeDisabled();
  });

  test('団体戦を作る: 個人戦のペア 1 組から作れる．チーム名は前後の空白を除く', async () => {
    const props = setup();
    await userEvent.click(screen.getByRole('button', { name: '団体戦を作る' }));
    const nameA = screen.getByLabelText('チームA の名前');
    await userEvent.clear(nameA);
    await userEvent.type(nameA, ' 東 ');
    await userEvent.click(screen.getByLabelText('田中 vs 伊藤'));
    // フォームの送信ボタン（「団体戦を作る」）
    const buttons = screen.getAllByRole('button', { name: '団体戦を作る' });
    await userEvent.click(buttons[buttons.length - 1]);
    expect(props.onCreate).toHaveBeenCalledWith({ team1Name: '東', team2Name: 'チームB', matchIds: ['m3'] });
  });

  test('団体戦を作る: チーム名が空・ペア未選択ならエラーで送らない', async () => {
    const props = setup();
    await userEvent.click(screen.getByRole('button', { name: '団体戦を作る' }));
    const submit = () => {
      const buttons = screen.getAllByRole('button', { name: '団体戦を作る' });
      return userEvent.click(buttons[buttons.length - 1]);
    };
    await submit();
    expect(screen.getByRole('alert')).toHaveTextContent(TEAM_MATCH_MESSAGES.noPairs);
    await userEvent.clear(screen.getByLabelText('チームB の名前'));
    await submit();
    expect(screen.getByRole('alert')).toHaveTextContent(TEAM_MATCH_MESSAGES.invalidTeamName);
    expect(props.onCreate).not.toHaveBeenCalled();
  });

  test('「変更」で名前を変えて保存すると onUpdate（今のペアを保つ）', async () => {
    const props = setup();
    await userEvent.click(screen.getByRole('button', { name: '変更' }));
    const nameB = screen.getByLabelText('チームB の名前');
    await userEvent.clear(nameB);
    await userEvent.type(nameB, '神戸');
    await userEvent.click(screen.getByRole('button', { name: '変更を保存' }));
    expect(props.onUpdate).toHaveBeenCalledWith('t1', {
      team1Name: '東京',
      team2Name: '神戸',
      matchIds: expect.arrayContaining(['m1', 'm2']),
    });
    expect((vi.mocked(props.onUpdate).mock.calls[0] as unknown[])[1]).toMatchObject({ matchIds: expect.not.arrayContaining(['m3']) });
  });

  test('「団体戦を解除」は確認してから onDissolve', async () => {
    const props = setup();
    await userEvent.click(screen.getByRole('button', { name: '団体戦を解除' }));
    expect(props.onDissolve).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: '解除' }));
    expect(props.onDissolve).toHaveBeenCalledWith('t1');
  });

  test('未保存の変更がある間（disabledReason あり）は団体戦の操作が無効で理由を出す', () => {
    setup({ disabledReason: TEAM_MATCH_MESSAGES.unsavedChanges });
    expect(screen.getByText(TEAM_MATCH_MESSAGES.unsavedChanges)).toBeInTheDocument();
    for (const name of ['ペアを追加', '変更', '団体戦を解除', '左右を入れ替え', '団体戦から外す', '団体戦を作る']) {
      for (const button of screen.getAllByRole('button', { name })) {
        expect(button).toBeDisabled();
      }
    }
  });

  test('renderTeamPairs を渡すと団体戦のペアはその描画で出す（団体戦のペアだけを渡す）', () => {
    const renderTeamPairs = vi.fn((pairs: MatchEditData[]) => <div>{pairs.map((p) => p.id).join(',')}</div>);
    setup({ renderTeamPairs });
    expect(screen.getByText('m1,m2')).toBeInTheDocument();
  });
});

// 仕様（Issue #258）: 団体戦の欄は入力途中を共有せず，保存するときに，フォームを開いた後のほかの人の変更を検知する
describe('TeamMatchEditPanel: フォームを開いている間にほかの人が変えた', () => {
  const PAIRS = [
    match('m1', 'a', 'b', { team_match_id: 't1' }),
    match('m2', 'c', 'd', { team_match_id: 't1' }),
    match('m3', 'e', 'f'),
  ];

  function renderPanel() {
    const props: React.ComponentProps<typeof TeamMatchEditPanel> = {
      matches: PAIRS,
      teamMatches: [TEAM],
      playerName: (id: string) => NAMES[id] ?? id,
      busy: false,
      error: null,
      disabledReason: null,
      onCreate: vi.fn(async () => true),
      onUpdate: vi.fn(async () => true),
      onDissolve: vi.fn(async () => true),
      onSwapSides: vi.fn(async () => true),
    };
    const view = render(<TeamMatchEditPanel {...props} />);
    return {
      props,
      update: (next: Partial<typeof props>) => view.rerender(<TeamMatchEditPanel {...props} {...next} />),
    };
  }

  /** 「変更」を開き，チームB の名前を神戸にする */
  async function editTeamB() {
    await userEvent.click(screen.getByRole('button', { name: '変更' }));
    const nameB = screen.getByLabelText('チームB の名前');
    await userEvent.clear(nameB);
    await userEvent.type(nameB, '神戸');
  }
  const save = () => userEvent.click(screen.getByRole('button', { name: '変更を保存' }));

  test('チーム名が変わっていたら送らずに知らせ，入力を残し，もう一度押すと自分の入力で保存する', async () => {
    const { props, update } = renderPanel();
    await editTeamB();
    update({ teamMatches: [{ ...TEAM, team1_name: '京都' }] });

    await save();
    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('京都 vs 大阪');
    expect(screen.getByLabelText('チームB の名前')).toHaveValue('神戸');

    await save();
    expect(props.onUpdate).toHaveBeenCalledWith('t1', { team1Name: '東京', team2Name: '神戸', matchIds: ['m1', 'm2'] });
  });

  test('含めるペアが変わっていても止める', async () => {
    const { props, update } = renderPanel();
    await editTeamB();
    update({ matches: PAIRS.map((m) => ({ ...m, team_match_id: 't1' })) });
    await save();
    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  test('結果だけが変わった・並び順だけが違うなら，止めずに保存する', async () => {
    const { props, update } = renderPanel();
    await editTeamB();
    update({ matches: [PAIRS[1], { ...PAIRS[0], winner_id: 'a' }, PAIRS[2]] });
    await save();
    expect(props.onUpdate).toHaveBeenCalledTimes(1);
  });

  test('新しく作るときも，選んだ後にほかの人が削除した・別の団体戦に入れたペアは送らない', async () => {
    const { props, update } = renderPanel();
    const individuals = ['m3', 'm4', 'm5'].map((id) => match(id, 'e', 'f'));
    update({ matches: [...PAIRS.slice(0, 2), ...individuals] });
    await userEvent.click(screen.getByRole('button', { name: '団体戦を作る' }));
    for (const checkbox of screen.getAllByRole('checkbox')) await userEvent.click(checkbox);
    for (const checkbox of screen.getAllByRole('checkbox')) expect(checkbox).toBeChecked();

    // m4 は削除され，m5 は t1 に入った
    update({ matches: [...PAIRS.slice(0, 2), individuals[0], { ...individuals[2], team_match_id: 't1' }] });
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    await userEvent.click(screen.getAllByRole('button', { name: '団体戦を作る' }).at(-1)!);
    expect(props.onCreate).toHaveBeenCalledWith(expect.objectContaining({ matchIds: ['m3'] }));
  });

  test('ほかの人が削除したペアは，もう一度押したときに送らない（画面に出ておらず，外せないため）', async () => {
    const { props, update } = renderPanel();
    await editTeamB();
    update({ matches: [PAIRS[0], PAIRS[2]] });
    await save();
    await save();
    expect(props.onUpdate).toHaveBeenCalledWith('t1', { team1Name: '東京', team2Name: '神戸', matchIds: ['m1'] });
  });

  // 仕様（Issue #391）: 無くなったかは，変更中の団体戦の ID が一覧にあるかだけで決める
  test('変更していない団体戦が解除されても，フォームは閉じず知らせない', async () => {
    const { update } = renderPanel();
    update({ teamMatches: [TEAM, OTHER_DAY_TEAM] });
    await editTeamB();
    update({ teamMatches: [TEAM] });
    expect(screen.getByLabelText('チームB の名前')).toHaveValue('神戸');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('何も変更していない・新しく作っている間に団体戦が解除されても，知らせない', async () => {
    const { update } = renderPanel();
    update({ teamMatches: [] });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    update({ teamMatches: [TEAM] });
    await userEvent.click(screen.getByRole('button', { name: '団体戦を作る' }));
    update({ teamMatches: [] });
    expect(screen.getByLabelText('チームB の名前')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('自分が別の団体戦を解除していても，変更中の団体戦をほかの人が解除したら知らせる', async () => {
    const { update } = renderPanel();
    await editTeamB();
    update({ teamMatches: [], ownDissolvedTeamIds: ['t9'] });
    expect(screen.queryByLabelText('チームB の名前')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(TEAM_MATCH_MESSAGES.dissolvedByOthers);
  });

  test('知らせは，次の操作を送り始めたら消え，送り終えても戻らない', async () => {
    const { update } = renderPanel();
    await editTeamB();
    update({ teamMatches: [] });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    update({ teamMatches: [], busy: true });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    update({ teamMatches: [] });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
