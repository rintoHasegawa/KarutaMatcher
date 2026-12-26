import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { MATCH_NO_MESSAGES } from '@/constants/messages';
import {
  createMatchDraftServer,
  draftOf,
  draftPair,
  draftPlayer,
  jsonRes,
  MatchDraftTestProvider,
  pid,
} from '@/test-utils/match-draft';
import { localToday } from '@/utils/local-date';

import { useMatchDraft } from '../contexts/match-draft-context';
import { draftAfterCommit } from '../utils/draft-state';
import type { MatchRecord } from '../utils/types';

import { MatchDecisionLayout } from './MatchDecisionLayout';
import { SavedMatchNotice } from './SavedMatchNotice';

// 並び順の設定は本テストの対象外なので固定値にする
vi.mock('@/features/grade-management/hooks/use-sort-settings', () => ({
  useSortSettings: () => ({ sortOrder: [] }),
}));

const NEXT_NO_PATH = '/api/matches/next-match-no';

/** 全員のペアが決まっている（保存できる）下書き */
const DECIDED = draftOf({
  participantIds: [1, 2, 3, 4].map(pid),
  pairs: [draftPair(pid(1), pid(2)), draftPair(pid(3), pid(4))],
});

let server: ReturnType<typeof createMatchDraftServer>;

/** @param nextNo - next-match-no の応答 */
function mockApi(nextNo: () => Response, draft = DECIDED) {
  server = createMatchDraftServer({ players: [1, 2, 3, 4].map((n) => draftPlayer(n)), draft });
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const u = String(url);
    if (u.startsWith(NEXT_NO_PATH)) return nextNo();
    return server.handle(u, init) ?? Promise.reject(new Error(`unexpected url: ${u}`));
  });
}

/** 画面と同じく，保存の表示（SavedMatchNotice）を並べる */
function Screen(props: Partial<React.ComponentProps<typeof MatchDecisionLayout>>) {
  const { lastCommit } = useMatchDraft();
  return (
    <>
      <SavedMatchNotice match={lastCommit} />
      <MatchDecisionLayout history={[]} restHistory={[]} {...props} />
    </>
  );
}

function renderLayout(props: Partial<React.ComponentProps<typeof MatchDecisionLayout>> = {}) {
  render(<Screen {...props} />, { wrapper: MatchDraftTestProvider });
}

const SAVED = /対戦データを保存しました/;

async function saveViaDialog() {
  await userEvent.click(await screen.findByRole('button', { name: '確定・保存' }));
  const dialog = await screen.findByRole('dialog');
  const buttons = within(dialog).getAllByRole('button');
  // 確認ダイアログの実行ボタン（キャンセル以外）を押す
  const confirm = buttons.find((b) => !/キャンセル/.test(b.textContent ?? ''));
  if (!confirm) throw new Error('confirm button not found');
  await userEvent.click(confirm);
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

// 仕様（Issue #192）: 「対戦を決める」画面の上部に日付と「第N試合」を表示する．
// 保存に成功すると次の番号に進む．番号の取得に失敗したら日付バナー内に alert を出す．
describe('MatchDecisionLayout の試合番号表示', () => {
  test('対戦を決める画面に今日の日付と次の試合番号が表示される', async () => {
    mockApi(() => jsonRes({ matchNo: 3 }), { ...DECIDED, pairs: [] });
    const today = localToday();

    renderLayout();

    expect(await screen.findByText('第3試合')).toBeInTheDocument();
    expect(screen.getByText(today)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('保存に成功すると次の番号が表示される', async () => {
    mockApi(() => jsonRes({ matchNo: 3 + server.commits.length }));

    renderLayout();
    expect(await screen.findByText('第3試合')).toBeInTheDocument();

    await saveViaDialog();

    expect(await screen.findByText('第4試合')).toBeInTheDocument();
    expect(screen.queryByText('第3試合')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(`対戦データを保存しました（${localToday()} 第1試合）`);
  });

  test('番号の取得に失敗したら日付バナー内に alert を表示し，番号は出さない', async () => {
    mockApi(() => jsonRes({ error: '失敗しました' }, 500), { ...DECIDED, pairs: [] });
    const today = localToday();

    renderLayout();

    // ユーザー判断: 保存時に番号を取り直すため，確認ダイアログと同じ「保存時に割り当てる」案内に揃える
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(MATCH_NO_MESSAGES.fetchFailedAssignOnSave);
    expect(alert).not.toHaveTextContent(MATCH_NO_MESSAGES.fetchFailed);
    const banner = screen.getByText(today).parentElement as HTMLElement;
    expect(banner).toContainElement(alert);
    expect(screen.queryByText(/第\d+試合/)).not.toBeInTheDocument();
  });

  // 仕様（SPEC_01 対戦決定 9）: 他の人が先に下書きを変えていれば確認を促し，先に保存していればそう伝えて何も作らない
  test.each([
    {
      label: '組み合わせを変えていた',
      change: () => server.writeByOther({ ...DECIDED, pairs: [draftPair(pid(1), pid(3)), draftPair(pid(2), pid(4))] }),
      message: MATCH_DRAFT_MESSAGES.changedByOthers,
    },
    {
      label: '同じ組み合わせを保存していた',
      change: () => server.writeByOther(draftAfterCommit(DECIDED)),
      message: MATCH_DRAFT_MESSAGES.alreadySaved,
    },
  ])('保存しようとしたら他の人が先に変更・保存していたとき，理由を表示して保存済みにしない（$label）', async ({ change, message }) => {
    mockApi(() => jsonRes({ matchNo: 3 }));
    renderLayout();
    await screen.findByRole('button', { name: '確定・保存' });
    change();

    await saveViaDialog();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(SAVED)).not.toBeInTheDocument();
  });
});

describe('MatchDecisionLayout の保存の表示', () => {
  const nextNo = () => jsonRes({ matchNo: 1 });

  test('次の操作（参加者を外す）で消える', async () => {
    mockApi(nextNo);
    renderLayout();
    await saveViaDialog();
    expect(await screen.findByText(SAVED)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '選手1を参加から外す' }));
    expect(screen.queryByText(SAVED)).not.toBeInTheDocument();
  });

  test('次の「確定・保存」の確認を開いたときに消える', async () => {
    mockApi(nextNo);
    renderLayout();
    await screen.findByRole('button', { name: '確定・保存' });
    // 保存の直後に，他の人が次のペアを組んだ状態にする
    server.on.commit.push((respond) => {
      const body = respond();
      server.writeByOther(DECIDED);
      return body.ok ? jsonRes({ matchNo: 1, ...server.row }, 201) : body;
    });
    await saveViaDialog();
    expect(await screen.findByText(SAVED)).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: '確定・保存' }));
    expect(screen.queryByText(SAVED)).not.toBeInTheDocument();
  });
});

describe('MatchDecisionLayout の「組み合わせをコピー」', () => {
  const TEXT = '選手1 - 選手2\n選手3 - 選手4';

  test('コピーしても下書きは書き換わらず，保存もされない．未対戦の人も書き添える', async () => {
    const user = userEvent.setup();
    mockApi(() => jsonRes({ matchNo: 3 }), { ...DECIDED, pairs: [draftPair(pid(1), pid(2))] });
    renderLayout();
    await screen.findByText('第3試合');

    await user.click(screen.getByRole('button', { name: '組み合わせをコピー' }));

    expect(await screen.findByText('コピーしました')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toMatch(/ 第3試合\n\n選手1 - 選手2\n\n未対戦: 選手3、選手4$/);
    expect(server.puts).toEqual([]);
    expect(server.commits).toEqual([]);
  });

  test('保存した直後の表示から，保存した組み合わせをコピーでき，保存の表示は消えない', async () => {
    const user = userEvent.setup();
    mockApi(() => jsonRes({ matchNo: 1 + server.commits.length }));
    renderLayout();
    await saveViaDialog();
    expect(await screen.findByText(SAVED)).toBeInTheDocument();

    // 保存で次の下書きは空になるため，残るボタンは保存の表示のものだけ
    await user.click(screen.getByRole('button', { name: '組み合わせをコピー' }));

    expect(await screen.findByText('コピーしました')).toBeInTheDocument();
    const copied = await navigator.clipboard.readText();
    expect(copied.split('\n')[0]).toMatch(/ 第1試合$/);
    expect(copied.endsWith(`\n\n${TEXT}`)).toBe(true);
    expect(screen.getByText(SAVED)).toBeInTheDocument();
  });
});

describe('MatchDecisionLayout の参加者の操作', () => {
  const nextNo = () => jsonRes({ matchNo: 1 });
  const listDialog = () => screen.queryByRole('dialog', { name: '参加者を一覧から選ぶ' });
  const lossDialog = () => screen.queryByText('参加者を変更')?.closest('dialog');

  /** 一覧を開いて「全解除」を押す */
  async function clearAll() {
    await userEvent.click(await screen.findByRole('button', { name: '一覧から選ぶ' }));
    await userEvent.click(within(listDialog()!).getByRole('button', { name: '全解除' }));
  }

  test('検索で追加した人が未対戦に入り，下書きに保存される', async () => {
    mockApi(nextNo, draftOf());
    renderLayout();
    expect(await screen.findByText('参加者を 2 人以上選んでください')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '対戦を決める' })).toBeDisabled();

    await userEvent.type(screen.getByRole('combobox', { name: '参加者を検索して追加' }), '選手1{Enter}選手2{Enter}');
    expect(screen.getByText('参加者（2名）')).toBeInTheDocument();
    expect(screen.getByText('未対戦（2名）')).toBeInTheDocument();
    expect(screen.queryByText('参加者を 2 人以上選んでください')).not.toBeInTheDocument();
    await waitFor(() => expect(server.draft().participantIds).toEqual([pid(1), pid(2)]));
  });

  test('ペアの選手をメニューから外すと，確認なしで外れ，相手は未対戦に戻る', async () => {
    mockApi(nextNo);
    renderLayout();
    fireEvent.contextMenu(await screen.findByRole('button', { name: /選手1/ }));
    await userEvent.click(screen.getByRole('button', { name: '参加から外す' }));

    expect(lossDialog()).not.toHaveAttribute('open');
    expect(screen.getByText('未対戦（1名）')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '選手2を参加から外す' })).toBeInTheDocument();
    await waitFor(() =>
      expect(server.draft()).toMatchObject({
        participantIds: [2, 3, 4].map(pid),
        pairs: [draftPair(pid(3), pid(4))],
      }),
    );
  });

  test('全解除でペアが消えるなら組数を示して確認し，キャンセルでは何も変えず，一覧も開いたままにする', async () => {
    mockApi(nextNo);
    renderLayout();
    await clearAll();
    const dialog = lossDialog()!;
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toHaveTextContent('2 組');

    await userEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    // ブラウザは閉じたときに close を発火する（jsdom の代わりは発火しない）
    fireEvent(dialog, new Event('close'));
    expect(dialog).not.toHaveAttribute('open');
    expect(listDialog()).toBeInTheDocument();
    expect(screen.getByText('参加者（4名）')).toBeInTheDocument();
    expect(server.puts).toEqual([]);
  });

  test('全解除の確認で「変更する」を押すと，全員とペアが外れる', async () => {
    mockApi(nextNo);
    renderLayout();
    await clearAll();
    await userEvent.click(within(lossDialog()!).getByRole('button', { name: '変更する' }));
    expect(screen.getByText('参加者（0名）')).toBeInTheDocument();
    await waitFor(() => expect(server.draft()).toMatchObject({ participantIds: [], pairs: [] }));
  });

  test('消えるペアが無ければ，確認なしで全解除する', async () => {
    mockApi(nextNo, { ...DECIDED, pairs: [] });
    renderLayout();
    await clearAll();
    expect(lossDialog()).not.toHaveAttribute('open');
    expect(screen.getByText('参加者（0名）')).toBeInTheDocument();
  });

  test('履歴を取得できていなくても，参加者選びと手動のペア作りはできる', async () => {
    mockApi(nextNo, { ...DECIDED, pairs: [] });
    renderLayout({ historyLoad: { ready: false, failed: true, retrying: false, onRetry: vi.fn() } });
    expect(await screen.findByRole('button', { name: '対戦を決める' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: /^選手1(?!を)/ }));
    await userEvent.click(screen.getByRole('button', { name: /^選手2(?!を)/ }));
    await waitFor(() => expect(server.draft().pairs).toEqual([draftPair(pid(1), pid(2))]));
    await userEvent.click(screen.getByRole('button', { name: '選手3を参加から外す' }));
    await waitFor(() => expect(server.draft().participantIds).toEqual([1, 2, 4].map(pid)));
  });

  test('選んだ時間帯の回答の印を，一覧に付ける', async () => {
    mockApi(nextNo);
    renderLayout({ attendanceMarks: new Map([[pid(1), 1], [pid(2), 2]]) });
    await userEvent.click(await screen.findByRole('button', { name: '一覧から選ぶ' }));
    expect(within(listDialog()!).getByRole('button', { name: /選手1/ })).toHaveTextContent('○');
    expect(within(listDialog()!).getByRole('button', { name: /選手2/ })).toHaveTextContent('△');
  });
});

// 仕様（SPEC_01 参加者の選択）: 前回の参加者を，今の参加者・ペアを残したまま足す
describe('MatchDecisionLayout の前回の参加者の追加', () => {
  const BUTTON = /^前回（.+）の参加者/;
  const nextNo = () => jsonRes({ matchNo: 1 });
  const match = (date: string, p1: number, p2: number): MatchRecord => ({
    id: `${date}-${p1}`,
    date,
    match_no: 1,
    player1_id: pid(p1),
    player2_id: pid(p2),
    player1_rank: 'C',
    player2_rank: 'C',
    note: '',
  });
  /** 選手 1・2 のペアだけが決まっている下書き */
  const ONE_PAIR = draftOf({ participantIds: [pid(1), pid(2)], pairs: [draftPair(pid(1), pid(2))] });

  test('押すと，今の参加者・ペアを残したまま前回の対戦・休みの選手が未対戦に入り，下書きに保存される', async () => {
    mockApi(nextNo, ONE_PAIR);
    renderLayout({
      history: [match('2020-12-18', 1, 3)],
      restHistory: [{ date: '2020-12-18', match_no: 1, player_id: pid(4) }],
    });

    await userEvent.click(await screen.findByRole('button', { name: '前回（2020/12/18）の参加者 2 名を追加' }));

    expect(screen.getByText('参加者（4名）')).toBeInTheDocument();
    expect(screen.getByText('未対戦（2名）')).toBeInTheDocument();
    // 足す人がいなくなったので消える
    expect(screen.queryByRole('button', { name: BUTTON })).not.toBeInTheDocument();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    const saved = server.draft();
    expect(saved.participantIds.toSorted()).toEqual([1, 2, 3, 4].map(pid));
    expect(saved.pairs).toEqual([draftPair(pid(1), pid(2))]);
  });

  test('前回の人が全員対象外なら，さらに前の日に足せる人がいても出さない', async () => {
    mockApi(nextNo, ONE_PAIR);
    renderLayout({ history: [match('2020-12-18', 1, 2), match('2020-12-11', 3, 4)] });
    expect(await screen.findByText('参加者（2名）')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: BUTTON })).not.toBeInTheDocument();
  });

  test('履歴を 1 度も取得できていないときは出さず，取得できたら出す', async () => {
    mockApi(nextNo, ONE_PAIR);
    const load = { retrying: false, onRetry: vi.fn() };
    // 取得できるまで，画面からは空の履歴が渡る（useDecisionHistory）
    const { rerender } = render(<Screen historyLoad={{ ...load, ready: false, failed: true }} />, {
      wrapper: MatchDraftTestProvider,
    });
    expect(await screen.findByText('参加者（2名）')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: BUTTON })).not.toBeInTheDocument();

    rerender(
      <Screen history={[match('2020-12-18', 3, 4)]} historyLoad={{ ...load, ready: true, failed: false }} />,
    );
    expect(screen.getByRole('button', { name: BUTTON })).toHaveTextContent('2 名');
  });
});
