import { describe, test, expect, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ComponentProps } from 'react';

import { MATCH_NO_MESSAGES } from '@/constants/messages';

import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';

import { MatchAddForm } from './MatchAddForm';
import type { AddPairEntry } from '../hooks/use-match-add';
import type { EditPlayer } from '../utils/types';

const PLAYERS: EditPlayer[] = [
  { id: 'p1', name: 'あ選手', name_kana: 'アセンシュ', rank: 'C', deleted_at: null },
  { id: 'p2', name: 'い選手', name_kana: 'イセンシュ', rank: 'C', deleted_at: null },
] as EditPlayer[];

const PAIR: AddPairEntry = { player1Id: 'p1', player2Id: 'p2', winnerId: null, cardDiff: '', note: '' };

function renderForm(overrides: Partial<ComponentProps<typeof MatchAddForm>> = {}) {
  const props: ComponentProps<typeof MatchAddForm> = {
    date: '2026-04-01',
    onDateChange: vi.fn(),
    matchNo: 3,
    onMatchNoChange: vi.fn(),
    maxMatchNo: 3,
    matchNoError: null,
    matchNoRetrying: false,
    onRetryMatchNo: vi.fn(),
    pairs: [PAIR],
    players: PLAYERS,
    usedPlayerIds: new Set(['p1', 'p2']),
    saving: false,
    error: null,
    onAddPair: vi.fn(),
    onRemovePair: vi.fn(),
    onUpdatePair: vi.fn(),
    onSave: vi.fn(),
    ...overrides,
  };
  render(<MatchAddForm {...props} />);
  return props;
}

const matchNoInput = () => screen.getByLabelText('試合番号') as HTMLInputElement;
const saveButton = () => screen.getByRole('button', { name: '保存' });

// 仕様（SPEC_01 対戦履歴の手入力追加）: 次の試合番号の取得中・取得失敗時は番号を未取得（空欄）
// として扱い，取得失敗時は番号欄の横にエラーを表示する．未取得の間は番号の入力と保存をできなくする
describe('MatchAddForm 試合番号', () => {
  test('番号を取得済みなら番号欄に表示され，入力・保存ができる', async () => {
    const user = userEvent.setup();
    const props = renderForm();

    expect(matchNoInput()).toHaveValue(3);
    expect(matchNoInput()).toBeEnabled();
    expect(saveButton()).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(saveButton());
    expect(props.onSave).toHaveBeenCalledTimes(1);
  });

  test('取得中（番号が null・エラーなし）は番号欄が空欄で入力不可，保存ボタンも無効', async () => {
    const user = userEvent.setup();
    const props = renderForm({ matchNo: null, maxMatchNo: null, matchNoError: null });

    expect(matchNoInput()).toHaveValue(null);
    expect(matchNoInput()).toBeDisabled();
    expect(saveButton()).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(saveButton());
    expect(props.onSave).not.toHaveBeenCalled();
  });

  test('取得失敗時は番号欄が空欄で入力不可，保存ボタンが無効で，エラーが表示される', async () => {
    const user = userEvent.setup();
    const props = renderForm({
      matchNo: null,
      maxMatchNo: null,
      matchNoError: MATCH_NO_MESSAGES.fetchFailed,
    });

    expect(matchNoInput()).toHaveValue(null);
    expect(matchNoInput()).toBeDisabled();
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(MATCH_NO_MESSAGES.fetchFailed);

    await user.type(matchNoInput(), '2');
    expect(props.onMatchNoChange).not.toHaveBeenCalled();
  });

  // 仕様（Issue #414）: 取得失敗のエラーに「再試行」を付け，取り直している間は「再試行中...」と出して押せなくする
  describe('「再試行」ボタン', () => {
    const FAILED = { matchNo: null, maxMatchNo: null, matchNoError: MATCH_NO_MESSAGES.fetchFailed };
    const retryButton = () => screen.queryByRole('button', { name: /再試行/ });

    test('エラーが無ければ，取得済みでも取得中でも出さない', () => {
      renderForm();
      expect(retryButton()).not.toBeInTheDocument();
      cleanup();
      renderForm({ matchNo: null, maxMatchNo: null });
      expect(retryButton()).not.toBeInTheDocument();
    });

    test('エラーの横に出て，押すと onRetryMatchNo を 1 回呼び，保存はしない', async () => {
      const user = userEvent.setup();
      const props = renderForm(FAILED);
      const button = within(screen.getByRole('alert')).getByRole('button', { name: '再試行' });

      await user.click(button);

      expect(props.onRetryMatchNo).toHaveBeenCalledTimes(1);
      expect(props.onSave).not.toHaveBeenCalled();
    });

    test('取り直している間は「再試行中...」と出して押せず，エラーは出したままで保存もできない', async () => {
      const user = userEvent.setup();
      const props = renderForm({ ...FAILED, matchNoRetrying: true });

      expect(retryButton()).toHaveTextContent('再試行中...');
      expect(retryButton()).toBeDisabled();
      expect(screen.getByRole('alert')).toHaveTextContent(MATCH_NO_MESSAGES.fetchFailed);
      expect(saveButton()).toBeDisabled();

      await user.click(retryButton()!);
      expect(props.onRetryMatchNo).not.toHaveBeenCalled();
    });
  });

  test('未取得の間は途中挿入（繰り下げ）の注意を表示しない', () => {
    renderForm({ matchNo: null, maxMatchNo: null, matchNoError: MATCH_NO_MESSAGES.fetchFailed });

    expect(screen.queryByText(/番号が1つずつ繰り下がります/)).not.toBeInTheDocument();
  });

  test('取得済みで上限より小さい番号なら繰り下げの注意を表示する', () => {
    renderForm({ matchNo: 2, maxMatchNo: 3 });

    expect(screen.getByText(/既存の第2試合以降の番号が1つずつ繰り下がります/)).toBeInTheDocument();
  });

  test('取得済みで末尾の番号なら繰り下げの注意を表示しない', () => {
    renderForm({ matchNo: 3, maxMatchNo: 3 });

    expect(screen.queryByText(/繰り下がります/)).not.toBeInTheDocument();
  });

  test('取得済みでもペアが無ければ保存ボタンは無効', () => {
    renderForm({ pairs: [], usedPlayerIds: new Set() });

    expect(saveButton()).toBeDisabled();
  });
});

// ---------------------------------------------------------------------------
// Issue #154: 640px 未満ではペアごとのカード型，sm 以上は従来の表．
// jsdom は CSS を適用しないためレイアウト（横はみ出し・表示切り替え）はブラウザ検証で確認済み．
// ここでは振る舞いとアクセシビリティ（label との結び付き・勝者の文字表示・削除）を確かめる
// ---------------------------------------------------------------------------

const FOUR_PLAYERS: EditPlayer[] = [
  ...PLAYERS,
  { id: 'p3', name: 'う選手', name_kana: 'ウセンシュ', rank: 'C', deleted_at: null },
  { id: 'p4', name: 'え選手', name_kana: 'エセンシュ', rank: 'C', deleted_at: null },
  { id: 'p5', name: 'お選手', name_kana: 'オセンシュ', rank: 'C', deleted_at: null },
  { id: 'p6', name: 'か選手', name_kana: 'カセンシュ', rank: 'C', deleted_at: null },
] as EditPlayer[];

const pair = (player1Id: string, player2Id: string, overrides: Partial<AddPairEntry> = {}): AddPairEntry => ({
  player1Id,
  player2Id,
  winnerId: null,
  cardDiff: '',
  note: '',
  ...overrides,
});

/** 親（use-match-add）の状態更新を最小限に再現し，入力がペアへ反映される流れを確かめるためのラッパー */
function StatefulForm({ initialPairs }: { initialPairs: AddPairEntry[] }) {
  const [pairs, setPairs] = useState<AddPairEntry[]>(initialPairs);
  return (
    <MatchAddForm
      date="2026-04-01"
      onDateChange={() => {}}
      matchNo={1}
      onMatchNoChange={() => {}}
      maxMatchNo={1}
      matchNoError={null}
      matchNoRetrying={false}
      onRetryMatchNo={() => {}}
      pairs={pairs}
      players={FOUR_PLAYERS}
      usedPlayerIds={new Set(pairs.flatMap((p) => [p.player1Id, p.player2Id]))}
      saving={false}
      error={null}
      onAddPair={(a, b) => setPairs((prev) => [...prev, pair(a, b)])}
      onRemovePair={(index) => setPairs((prev) => prev.filter((_, i) => i !== index))}
      onUpdatePair={(index, field, value) =>
        setPairs((prev) => prev.map((p, i) => (i === index ? { ...p, [field]: value } : p)))
      }
      onSave={() => {}}
    />
  );
}

const rowOf = (el: HTMLElement) => el.closest('tr') as HTMLElement;
const diffInputs = () => screen.getAllByLabelText('枚数差') as HTMLInputElement[];
const noteInputs = () => screen.getAllByLabelText('備考') as HTMLInputElement[];

describe('MatchAddForm ペアの入力欄（Issue #154）', () => {
  test('各ペアの枚数差・備考の入力欄が label で取得でき，ペアごとに別の入力欄になる', () => {
    renderForm({
      pairs: [pair('p1', 'p2'), pair('p3', 'p4'), pair('p5', 'p6')],
      players: FOUR_PLAYERS,
      usedPlayerIds: new Set(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']),
    });

    const diffs = diffInputs();
    const notes = noteInputs();
    expect(diffs).toHaveLength(3);
    expect(notes).toHaveLength(3);

    // id がペア間・欄間で重複しない（label の for が別の入力欄を指さない）
    const ids = [...diffs, ...notes].map((el) => el.id);
    expect(ids.every((id) => id !== '')).toBe(true);
    expect(new Set(ids).size).toBe(6);
    expect(document.querySelectorAll('label[for]').length).toBeGreaterThanOrEqual(6);
    for (const id of ids) {
      expect(document.querySelectorAll(`[id="${CSS.escape(id)}"]`)).toHaveLength(1);
    }

    // label で取れた入力欄が，それぞれ該当ペアの行に属する
    expect(within(rowOf(diffs[1])).getByRole('button', { name: 'う選手' })).toBeInTheDocument();
    expect(within(rowOf(notes[2])).getByRole('button', { name: 'お選手' })).toBeInTheDocument();
  });

  test('枚数差・備考の入力が該当ペアの index で通知される', async () => {
    const user = userEvent.setup();
    const props = renderForm({
      pairs: [pair('p1', 'p2'), pair('p3', 'p4')],
      players: FOUR_PLAYERS,
      usedPlayerIds: new Set(['p1', 'p2', 'p3', 'p4']),
    });

    await user.type(diffInputs()[1], '5');
    expect(props.onUpdatePair).toHaveBeenLastCalledWith(1, 'cardDiff', '5');

    await user.type(noteInputs()[0], 'x');
    expect(props.onUpdatePair).toHaveBeenLastCalledWith(0, 'note', 'x');
  });

  test('枚数差には数字以外を入力できない', async () => {
    const user = userEvent.setup();
    const props = renderForm();

    await user.type(diffInputs()[0], 'a');
    expect(props.onUpdatePair).toHaveBeenLastCalledWith(0, 'cardDiff', '');
  });

  test('入力した値が該当ペアの入力欄にだけ反映される', async () => {
    const user = userEvent.setup();
    render(<StatefulForm initialPairs={[pair('p1', 'p2'), pair('p3', 'p4')]} />);

    await user.type(diffInputs()[0], '12');
    await user.type(noteInputs()[1], '払い手');

    expect(diffInputs()[0]).toHaveValue('12');
    expect(diffInputs()[1]).toHaveValue('');
    expect(noteInputs()[0]).toHaveValue('');
    expect(noteInputs()[1]).toHaveValue('払い手');
  });
});

describe('MatchAddForm 勝者の表示（Issue #154）', () => {
  test('未選択 → 選手をタップで「勝者: 名前」→ 同じ選手を再タップで未選択に戻る', async () => {
    const user = userEvent.setup();
    render(<StatefulForm initialPairs={[pair('p1', 'p2')]} />);

    expect(screen.getByText('勝者: 未選択（勝った選手をタップ）')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'い選手' }));
    expect(screen.getByText('勝者: い選手')).toBeInTheDocument();
    expect(screen.queryByText(/未選択（勝った選手をタップ）/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'い選手' }));
    expect(screen.getByText('勝者: 未選択（勝った選手をタップ）')).toBeInTheDocument();
  });

  test('勝者を相手に切り替えると表示も切り替わる', async () => {
    const user = userEvent.setup();
    render(<StatefulForm initialPairs={[pair('p1', 'p2')]} />);

    await user.click(screen.getByRole('button', { name: 'あ選手' }));
    expect(screen.getByText('勝者: あ選手')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'い選手' }));
    expect(screen.getByText('勝者: い選手')).toBeInTheDocument();
    expect(screen.queryByText('勝者: あ選手')).not.toBeInTheDocument();
  });

  test('勝者の表示はペアごとに独立している', async () => {
    const user = userEvent.setup();
    render(<StatefulForm initialPairs={[pair('p1', 'p2'), pair('p3', 'p4')]} />);

    await user.click(screen.getByRole('button', { name: 'え選手' }));

    const row1 = rowOf(screen.getByRole('button', { name: 'あ選手' }));
    const row2 = rowOf(screen.getByRole('button', { name: 'え選手' }));
    expect(within(row1).getByText('勝者: 未選択（勝った選手をタップ）')).toBeInTheDocument();
    expect(within(row2).getByText('勝者: え選手')).toBeInTheDocument();
  });

  test('選手のタップで該当ペアの勝者が通知され，勝者を再タップすると null が通知される', async () => {
    const user = userEvent.setup();
    const props = renderForm({ pairs: [pair('p1', 'p2', { winnerId: 'p1' })] });

    expect(screen.getByText('勝者: あ選手')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'あ選手' }));
    expect(props.onUpdatePair).toHaveBeenLastCalledWith(0, 'winnerId', null);

    await user.click(screen.getByRole('button', { name: 'い選手' }));
    expect(props.onUpdatePair).toHaveBeenLastCalledWith(0, 'winnerId', 'p2');
  });
});

describe('MatchAddForm ペアの削除（Issue #154）', () => {
  test('削除ボタンは各ペアに 1 つずつあり，アクセシブル名は「ペアを削除」', () => {
    renderForm({
      pairs: [pair('p1', 'p2'), pair('p3', 'p4')],
      players: FOUR_PLAYERS,
      usedPlayerIds: new Set(['p1', 'p2', 'p3', 'p4']),
    });

    expect(screen.getAllByRole('button', { name: 'ペアを削除' })).toHaveLength(2);
  });

  test('削除ボタンで該当ペアの index が通知される', async () => {
    const user = userEvent.setup();
    const props = renderForm({
      pairs: [pair('p1', 'p2'), pair('p3', 'p4')],
      players: FOUR_PLAYERS,
      usedPlayerIds: new Set(['p1', 'p2', 'p3', 'p4']),
    });

    await user.click(screen.getAllByRole('button', { name: 'ペアを削除' })[1]);
    expect(props.onRemovePair).toHaveBeenCalledWith(1);
  });

  test('中央のペアを削除すると該当ペアだけ消え，残りのペアの入力値・勝者がずれない', async () => {
    const user = userEvent.setup();
    render(
      <StatefulForm
        initialPairs={[
          pair('p1', 'p2', { cardDiff: '3', note: '一組目', winnerId: 'p1' }),
          pair('p3', 'p4', { cardDiff: '7', note: '二組目', winnerId: 'p4' }),
          pair('p5', 'p6', { cardDiff: '11', note: '三組目' }),
        ]}
      />,
    );

    await user.click(screen.getAllByRole('button', { name: 'ペアを削除' })[1]);

    expect(screen.getByText('対戦ペア（2組）')).toBeInTheDocument();
    // 削除したペアの選手は表から消え，追加候補の一覧に戻る
    const table = screen.getByRole('table');
    expect(within(table).queryByRole('button', { name: 'う選手' })).not.toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: 'え選手' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'う選手' })).toBeInTheDocument();

    const diffs = diffInputs();
    const notes = noteInputs();
    expect(diffs.map((el) => el.value)).toEqual(['3', '11']);
    expect(notes.map((el) => el.value)).toEqual(['一組目', '三組目']);

    const row1 = rowOf(screen.getByRole('button', { name: 'あ選手' }));
    const row2 = rowOf(screen.getByRole('button', { name: 'お選手' }));
    expect(within(row1).getByText('勝者: あ選手')).toBeInTheDocument();
    expect(within(row2).getByText('勝者: 未選択（勝った選手をタップ）')).toBeInTheDocument();
    expect(within(row2).getByLabelText('枚数差')).toHaveValue('11');

    // 削除後も label と入力欄の結び付きが崩れない（id が重複しない）
    const ids = [...diffs, ...notes].map((el) => el.id);
    expect(new Set(ids).size).toBe(4);
  });

  test('最後の 1 組を削除するとペアの一覧が消え，保存できなくなる', async () => {
    const user = userEvent.setup();
    render(<StatefulForm initialPairs={[pair('p1', 'p2')]} />);

    await user.click(screen.getByRole('button', { name: 'ペアを削除' }));

    expect(screen.queryByText(/対戦ペア（/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('枚数差')).not.toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  test('削除した後に追加したペアの入力欄は空で始まる', async () => {
    const user = userEvent.setup();
    render(<StatefulForm initialPairs={[pair('p1', 'p2', { cardDiff: '4', note: 'メモ' }), pair('p3', 'p4')]} />);

    await user.click(screen.getAllByRole('button', { name: 'ペアを削除' })[0]);
    await user.click(screen.getByRole('button', { name: 'あ選手' }));
    await user.click(screen.getByRole('button', { name: 'い選手' }));

    expect(diffInputs().map((el) => el.value)).toEqual(['', '']);
    expect(noteInputs().map((el) => el.value)).toEqual(['', '']);
  });
});

/**
 * 仕様（今回合意）: ペア追加の検索欄は placeholder「名前・よみ・ローマ字」で，打った文字を変換しない．
 * 名前・よみ（ひらがな／カタカナ）・ローマ字で選手を絞り込める．
 */
describe('MatchAddForm ペア追加の検索欄', () => {
  const KANA_PLAYERS: EditPlayer[] = [
    { id: 'y1', name: '山田太郎', name_kana: 'やまだたろう', rank: 'C', deleted_at: null },
    { id: 'y2', name: '鈴木花子', name_kana: 'すずきはなこ', rank: 'C', deleted_at: null },
    // 旧形式（カタカナ）の読み
    { id: 'y3', name: '佐藤一郎', name_kana: 'サトウイチロウ', rank: 'C', deleted_at: null },
  ] as EditPlayer[];

  function renderSearch() {
    renderForm({ players: KANA_PLAYERS, usedPlayerIds: new Set(), pairs: [] });
    return screen.getByPlaceholderText(PLAYER_SEARCH_PLACEHOLDER);
  }

  test('placeholder は「名前・よみ・ローマ字」', () => {
    renderSearch();

    expect(PLAYER_SEARCH_PLACEHOLDER).toBe('名前・よみ・ローマ字');
  });

  test.each([
    ['ローマ字', 'yamada'],
    ['ローマ字（途中まで）', 'yam'],
    ['ひらがな', 'やまだ'],
    ['カタカナ', 'ヤマダ'],
    ['名前', '山田'],
  ])('%s で絞り込める', async (_label, keyword) => {
    const user = userEvent.setup();
    const input = renderSearch();

    await user.type(input, keyword);

    expect(screen.getByRole('button', { name: '山田太郎' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '鈴木花子' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '佐藤一郎' })).not.toBeInTheDocument();
  });

  test('旧形式（カタカナ）の読みの選手もローマ字・ひらがなで見つかる', async () => {
    const user = userEvent.setup();
    const input = renderSearch();

    await user.type(input, 'satou');
    expect(screen.getByRole('button', { name: '佐藤一郎' })).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, 'さとう');
    expect(screen.getByRole('button', { name: '佐藤一郎' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '山田太郎' })).not.toBeInTheDocument();
  });

  test.each([
    ['カタカナ', 'ヤマダ'],
    ['ひらがな', 'やまだ'],
  ])('打った %s は変換されずにそのまま欄に残る', async (_label, keyword) => {
    const user = userEvent.setup();
    const input = renderSearch();

    await user.type(input, keyword);

    expect(input).toHaveValue(keyword);
  });

  test('一致しなければ「該当する選手がいません」を表示する', async () => {
    const user = userEvent.setup();
    const input = renderSearch();

    await user.type(input, 'zzz');

    expect(screen.getByText('該当する選手がいません')).toBeInTheDocument();
  });
});

/** 特性化テスト: ペア追加の候補のボタンの一覧（0 件の文言・上限・選択中の表示）の現状を固定する */
describe('MatchAddForm ペア追加の候補の一覧', () => {
  const CANDIDATES: EditPlayer[] = Array.from({ length: 21 }, (_, i) => ({
    id: `c${i + 1}`,
    name: `候補${i + 1}`,
    name_kana: '',
    rank: 'C',
    deleted_at: null,
  }));
  const BASE = 'rounded-md border px-3 py-1.5 text-sm transition-colors';
  const NORMAL = `${BASE} border-gray-300 bg-white text-gray-700 hover:bg-gray-50`;
  const SELECTED = `${BASE} border-blue-500 bg-blue-100 font-bold text-blue-700`;

  test('先頭の 20 人を順に出し，選択中だけを強調して，2 人目の選択でペアを追加する', async () => {
    const user = userEvent.setup();
    const { onAddPair } = renderForm({ players: CANDIDATES, usedPlayerIds: new Set(), pairs: [] });
    const buttons = screen.getAllByRole('button', { name: /^候補/ });
    expect(buttons.map((b) => b.textContent)).toEqual(CANDIDATES.slice(0, 20).map((p) => p.name));
    expect(buttons[0].parentElement).toHaveAttribute('class', 'flex flex-wrap gap-1.5');

    await user.click(buttons[1]);
    expect(buttons[0]).toHaveAttribute('class', NORMAL);
    expect(buttons[1]).toHaveAttribute('class', SELECTED);

    await user.click(buttons[0]);
    expect(onAddPair).toHaveBeenCalledTimes(1);
    expect(onAddPair).toHaveBeenCalledWith('c2', 'c1');
    expect(buttons[1]).toHaveAttribute('class', NORMAL);
  });

  test('追加できる選手がいなければ「追加可能な選手がいません」を出す', () => {
    renderForm();

    expect(screen.getByText('追加可能な選手がいません')).toHaveAttribute('class', 'text-xs text-gray-500');
  });
});
