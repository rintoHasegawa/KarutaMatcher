import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_HISTORY_LOAD_MESSAGES } from '@/constants/messages';
import { computeDecision } from '@/features/match-decision/hooks/match-decision-compute';
import { renderWithAuth } from '@/test-utils/auth';
import { createMatchDraftServer, draftOf, draftPair, draftPlayer, jsonRes, pid } from '@/test-utils/match-draft';
import { emitDbChange } from '@/test-utils/realtime';
import { localToday } from '@/utils/local-date';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

// 計算はそのまま動かし，渡った履歴だけを確かめる（組の重複は乱数で避けられてしまうことがある）
vi.mock('@/features/match-decision/hooks/match-decision-compute', { spy: true });

import MatchesLayout from './layout';
import MatchesPage from './page';

/**
 * 仕様: 組み合わせの計算に使う対戦・休みの履歴
 * - 最初の取得が片方でも失敗したら警告と「再試行」を出し，「対戦を決める」を押せない（参加者選び・手動のペア作りはできる）
 * - 他の人の保存による取り直しに失敗したら，前回の履歴を残して警告だけ出し，決められる
 * - 自分の保存の後は通知を待たずに取り直し，保存中と取り直しに成功するまで「対戦を決める」を押せない（Issue #339）
 * - 「対戦を決める」を押すたびに取り直し，終わった時点の参加者・ペアと履歴で計算する（Issue #354）
 */

const PLAYERS = ['あ', 'い', 'う', 'え'].map((c, i) => draftPlayer(i + 1, { name: `${c}選手` }));

/** 直近の対戦（matchNo の試合で a と b が当たった） */
function match(matchNo: number, a: number, b: number) {
  return {
    id: `m${matchNo}-${a}-${b}`,
    date: localToday(),
    match_no: matchNo,
    player1_id: pid(a),
    player2_id: pid(b),
    player1_rank: 'C',
    player2_rank: 'C',
    note: null,
  };
}

/** 4 人の直近 2 試合．連続対戦を避けると，次に組めるのは 1-4・2-3 だけになる（新しい順） */
const TWO_ROUNDS = [match(2, 1, 3), match(2, 2, 4), match(1, 1, 2), match(1, 3, 4)];
/** 第 1 試合だけの履歴（TWO_ROUNDS から第 2 試合を除いたもの） */
const FIRST_ROUND = [match(1, 1, 2), match(1, 3, 4)];
const ONLY_FRESH_PAIRING = [`${pid(1)}:${pid(4)}`, `${pid(2)}:${pid(3)}`];

const failure = () => jsonRes({ error: 'x' }, 500);

/** 対戦・休みの履歴の応答（テストの途中で差し替える） */
let api: { matches: () => Response | Promise<Response>; rests: () => Response | Promise<Response> };
let server: ReturnType<typeof createMatchDraftServer>;

function setup(participants: number[]) {
  api = { matches: () => jsonRes([]), rests: () => jsonRes([]) };
  server = createMatchDraftServer({
    players: PLAYERS,
    draft: draftOf({ participantIds: participants.map(pid) }),
  });
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const path = String(url);
    if (path.startsWith('/api/matches/next-match-no')) return jsonRes({ matchNo: 3 });
    if (path === '/api/matches') return api.matches();
    if (path === '/api/match-rests') return api.rests();
    if (path.startsWith('/api/sort-settings')) return jsonRes({ sortOrder: ['name'] });
    return server.handle(url, init) ?? jsonRes([]);
  });
}

function renderPage() {
  return renderWithAuth(
    <MatchesLayout>
      <MatchesPage />
    </MatchesLayout>,
  );
}

const findDecideButton = () => screen.findByRole('button', { name: '対戦を決める' });

/** 最後の計算に渡った対戦の履歴（新しい順の ID） */
const historyIds = () => vi.mocked(computeDecision).mock.lastCall?.[1].map((m) => m.id);
const idsOf = (matches: { id: string }[]) => matches.map((m) => m.id);

/** 対戦の履歴の応答を手元で返すまで止める．返した後の取得には，止めずに同じ内容を返す */
function holdMatches(matches = TWO_ROUNDS) {
  const waiting: (() => void)[] = [];
  api.matches = () => new Promise((resolve) => waiting.push(() => resolve(jsonRes(matches))));
  return {
    count: () => waiting.length,
    release: () => {
      api.matches = () => jsonRes(matches);
      waiting.forEach((respond) => respond());
    },
  };
}

/** 「対戦を決める」を押し，下書きに書かれたペア（順序によらない）を返す */
async function decide(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await findDecideButton());
  await waitFor(() => expect(server.draft().pairs.length).toBeGreaterThan(0));
  return server
    .draft()
    .pairs.map(({ p1, p2 }) => [p1, p2].sort().join(':'))
    .sort();
}

describe('MatchesPage: 組み合わせに使う履歴', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    // 取得の失敗はコンソールにも出る（テストの出力を汚さない）
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(computeDecision).mockClear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  test('最初の取得の結果が出るまでは読み込み中のままにする（履歴なしで決めさせない）', async () => {
    setup([1, 2]);
    let release = () => {};
    api.matches = () => new Promise((resolve) => (release = () => resolve(jsonRes([]))));
    renderPage();

    await waitFor(() => expect(server.gets).toBe(1));
    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '対戦を決める' })).not.toBeInTheDocument();

    release();
    expect(await findDecideButton()).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('取得した対戦履歴を踏まえて，直近の相手を避けて組む', async () => {
    const user = userEvent.setup();
    setup([1, 2, 3, 4]);
    api.matches = () => jsonRes(TWO_ROUNDS);
    renderPage();

    expect(await decide(user)).toEqual(ONLY_FRESH_PAIRING);
  });

  test('取得した休み履歴を踏まえて，休んでいない選手を休みにする', async () => {
    const user = userEvent.setup();
    setup([1, 2, 3]);
    api.rests = () => jsonRes([1, 2].map((n) => ({ player_id: pid(n), date: localToday(), match_no: n })));
    renderPage();

    expect(await decide(user)).toEqual([`${pid(1)}:${pid(2)}`]);
    expect(server.draft().restPlayerId).toBe(pid(3));
  });

  test.each([{ kind: 'matches' as const, label: '対戦' }, { kind: 'rests' as const, label: '休み' }])(
    '最初の取得で片方の履歴だけ失敗しても，警告を出して「対戦を決める」を押せなくし，再試行で取れたら決められる（$label）',
    async ({ kind }) => {
      const user = userEvent.setup();
      setup([1, 2, 3, 4]);
      api.matches = () => jsonRes(TWO_ROUNDS);
      const succeed = api[kind];
      api[kind] = failure;
      renderPage();

      expect(await screen.findByRole('alert')).toHaveTextContent(MATCH_HISTORY_LOAD_MESSAGES.loadFailed);
      expect(await findDecideButton()).toBeDisabled();

      api[kind] = succeed;
      await user.click(screen.getByRole('button', { name: '再試行' }));

      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
      expect(await decide(user)).toEqual(ONLY_FRESH_PAIRING);
    },
  );

  test('履歴を取得できていなくても，参加者選びと手動のペア作りはできる', async () => {
    const user = userEvent.setup();
    setup([1]);
    api.matches = failure;
    renderPage();
    await screen.findByRole('alert');

    await user.type(screen.getByRole('combobox', { name: '参加者を検索して追加' }), 'い選手{Enter}');
    expect(await screen.findByRole('heading', { name: '参加者（2名）' })).toBeInTheDocument();
    await user.click(screen.getByText('あ選手'));
    await user.click(screen.getByText('い選手'));

    expect(await screen.findByRole('heading', { name: '対戦ペア（1組）' })).toBeInTheDocument();
    expect(await findDecideButton()).toBeDisabled();
  });

  test('他の人が対戦を保存したら履歴を取り直し，それを踏まえて組む', async () => {
    const user = userEvent.setup();
    setup([1, 2, 3, 4]);
    // 取り直す前は，次に組むべき 1-4・2-3 が直近の相手になっている
    api.matches = () => jsonRes([match(1, 1, 4), match(1, 2, 3)]);
    renderPage();
    await findDecideButton();

    let served = 0;
    api.matches = () => {
      served += 1;
      return jsonRes(TWO_ROUNDS);
    };
    emitDbChange('matches');
    await waitFor(() => expect(served).toBe(1));
    // 応答が画面に反映されるのを待つ（取り直しは画面に表示が出ない）
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // 押したときの取り直しは失敗させ，通知で取り直した履歴が使われることを確かめる
    api.matches = failure;
    expect(await decide(user)).toEqual(ONLY_FRESH_PAIRING);
    expect(historyIds()).toEqual(idsOf(TWO_ROUNDS));
  });

  test('取り直しに失敗したら，前回の履歴を残して警告だけ出し，決められる．次の取り直しで警告は消える', async () => {
    const user = userEvent.setup();
    setup([1, 2, 3, 4]);
    api.matches = () => jsonRes(TWO_ROUNDS);
    renderPage();
    await findDecideButton();

    api.matches = failure;
    emitDbChange('matches');

    expect(await screen.findByRole('alert')).toHaveTextContent(MATCH_HISTORY_LOAD_MESSAGES.refreshFailed);
    expect(await decide(user)).toEqual(ONLY_FRESH_PAIRING);

    api.matches = () => jsonRes(TWO_ROUNDS);
    emitDbChange('match_rests');
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  /** リアルタイムの通知は 1 度も流さない（接続が切れていても同じように動くことの確認を兼ねる） */
  describe('自分の保存の後（通知なし）', () => {
    const SAVED_NOTICE = /対戦データを保存しました/;
    const decideButton = () => screen.getByRole('button', { name: '対戦を決める' });

    /** 第 1 試合が履歴にあり，第 2 試合（1-3・2-4）を決め終えた画面を開く */
    async function renderDecided() {
      const user = userEvent.setup();
      setup([1, 2, 3, 4]);
      server.row.state = draftOf({
        participantIds: [1, 2, 3, 4].map(pid),
        pairs: [draftPair(pid(1), pid(3)), draftPair(pid(2), pid(4))],
      });
      api.matches = () => jsonRes(FIRST_ROUND);
      renderPage();
      expect(await findDecideButton()).toBeEnabled();
      return user;
    }

    async function save(user: ReturnType<typeof userEvent.setup>) {
      const button = screen.getByRole('button', { name: '確定・保存' });
      await waitFor(() => expect(button).toBeEnabled());
      await user.click(button);
      const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: '保存' });
      await waitFor(() => expect(confirm).toBeEnabled());
      await user.click(confirm);
    }

    test('保存中から履歴を取り直すまで押せず，取り直した後は保存した試合を含む履歴で計算する', async () => {
      const user = await renderDecided();
      let finishCommit = () => {};
      server.on.commit.push((respond) => new Promise((resolve) => (finishCommit = () => resolve(respond()))));
      const history = holdMatches();

      await save(user);
      expect(await screen.findByRole('button', { name: '保存中...' })).toBeInTheDocument();
      expect(decideButton()).toBeDisabled();

      finishCommit();
      expect(await screen.findByText(SAVED_NOTICE)).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('heading', { name: /^対戦ペア/ })).not.toBeInTheDocument());
      expect(decideButton()).toBeDisabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      history.release();
      await waitFor(() => expect(decideButton()).toBeEnabled());
      await decide(user);
      expect(historyIds()).toEqual(idsOf(TWO_ROUNDS));
    });

    test('取り直しの間も参加者選びと手動のペア作りはでき，その操作で保存の表示が消えても押せないまま', async () => {
      const user = await renderDecided();
      const history = holdMatches();
      await save(user);
      await screen.findByText(SAVED_NOTICE);

      await user.click(screen.getByRole('button', { name: 'え選手を参加から外す' }));
      expect(await screen.findByRole('heading', { name: '参加者（3名）' })).toBeInTheDocument();
      expect(screen.queryByText(SAVED_NOTICE)).not.toBeInTheDocument();
      expect(decideButton()).toBeDisabled();

      await user.type(screen.getByRole('combobox', { name: '参加者を検索して追加' }), 'え選手{Enter}');
      expect(await screen.findByRole('heading', { name: '参加者（4名）' })).toBeInTheDocument();
      await user.click(screen.getByText('あ選手'));
      await user.click(screen.getByText('い選手'));
      expect(await screen.findByRole('heading', { name: '対戦ペア（1組）' })).toBeInTheDocument();
      expect(decideButton()).toBeDisabled();

      // 押せなかったのは履歴を待っていたためで，参加者やペアの状態のためではない
      history.release();
      await waitFor(() => expect(decideButton()).toBeEnabled());
      expect(computeDecision).not.toHaveBeenCalled();
    });

    test('取り直しに失敗したら警告を出して押せず，再試行で取れたら保存した試合を含む履歴で計算する', async () => {
      const user = await renderDecided();
      api.matches = failure;
      await save(user);

      expect(await screen.findByRole('alert')).toHaveTextContent(MATCH_HISTORY_LOAD_MESSAGES.reloadAfterSaveFailed);
      await screen.findByText(SAVED_NOTICE);
      expect(decideButton()).toBeDisabled();

      api.matches = () => jsonRes(TWO_ROUNDS);
      await user.click(screen.getByRole('button', { name: '再試行' }));
      await waitFor(() => expect(decideButton()).toBeEnabled());
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await decide(user);
      expect(historyIds()).toEqual(idsOf(TWO_ROUNDS));
    });
  });

  /** リアルタイムの通知は 1 度も流さない（接続が切れている間に他の人が保存した状態．Issue #354） */
  describe('「対戦を決める」を押したときの取り直し（通知なし）', () => {
    const decidingButton = () => screen.findByRole('button', { name: '決定中...' });
    const saveButton = () => screen.getByRole('button', { name: '確定・保存' });

    /** 第 1 試合だけが履歴にある画面を開く */
    async function renderWithFirstRound(participants = [1, 2, 3, 4]) {
      const user = userEvent.setup();
      setup(participants);
      api.matches = () => jsonRes(FIRST_ROUND);
      const { rerender } = renderPage();
      expect(await findDecideButton()).toBeEnabled();
      return { user, rerender };
    }

    /** 応答と，それによる再描画・下書きへの書き込みが済むまで待つ（何も起きないことの確認用） */
    const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));

    test('他の人が保存した試合・休みを含む履歴で計算する．押すたびに取り直す', async () => {
      const { user } = await renderWithFirstRound();
      const rests = [{ player_id: pid(1), date: localToday(), match_no: 2 }];
      api.matches = () => jsonRes(TWO_ROUNDS);
      api.rests = () => jsonRes(rests);

      expect(await decide(user)).toEqual(ONLY_FRESH_PAIRING);
      expect(historyIds()).toEqual(idsOf(TWO_ROUNDS));
      expect(vi.mocked(computeDecision).mock.lastCall?.[2]).toEqual(rests);

      const threeRounds = [match(3, 1, 4), match(3, 2, 3), ...TWO_ROUNDS];
      api.matches = () => jsonRes(threeRounds);
      await user.click(await findDecideButton());
      await waitFor(() => expect(computeDecision).toHaveBeenCalledTimes(2));
      expect(historyIds()).toEqual(idsOf(threeRounds));
    });

    test('待つ間は「決定中...」になり，決め直しも保存も押せない．終わったら 1 回だけ計算して元に戻る', async () => {
      const { user } = await renderWithFirstRound();
      await decide(user);
      await waitFor(() => expect(saveButton()).toBeEnabled());
      vi.mocked(computeDecision).mockClear();

      const history = holdMatches();
      await user.click(await findDecideButton());
      const button = await decidingButton();
      expect(button).toBeDisabled();
      expect(saveButton()).toBeDisabled();
      await user.click(button);
      await user.click(saveButton());
      expect(history.count()).toBe(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(computeDecision).not.toHaveBeenCalled();

      history.release();
      expect(await findDecideButton()).toBeEnabled();
      await waitFor(() => expect(saveButton()).toBeEnabled());
      expect(computeDecision).toHaveBeenCalledTimes(1);
      expect(server.commits).toEqual([]);
    });

    test('待つ間に参加者を変えたら，変えた後の参加者で計算する', async () => {
      const { user } = await renderWithFirstRound([1, 2, 3]);
      const history = holdMatches();
      await user.click(await findDecideButton());
      await decidingButton();

      await user.click(screen.getByRole('button', { name: 'う選手を参加から外す' }));
      await user.type(screen.getByRole('combobox', { name: '参加者を検索して追加' }), 'え選手{Enter}');
      await screen.findByRole('button', { name: 'え選手を参加から外す' });
      expect(await decidingButton()).toBeDisabled();

      history.release();
      await waitFor(() => expect(server.draft().pairs).toHaveLength(1));
      const [{ p1, p2 }] = server.draft().pairs;
      const { restPlayerId, participantIds } = server.draft();
      expect([p1, p2, restPlayerId].sort()).toEqual([1, 2, 4].map(pid));
      expect([...participantIds].sort()).toEqual([1, 2, 4].map(pid));
    });

    test('待つ間に人数が足りなくなったら，何もせず元のボタンに戻る', async () => {
      const { user } = await renderWithFirstRound([1, 2]);
      const history = holdMatches();
      await user.click(await findDecideButton());
      await decidingButton();
      await user.click(screen.getByRole('button', { name: 'い選手を参加から外す' }));
      await screen.findByRole('heading', { name: '参加者（1名）' });

      history.release();
      expect(await findDecideButton()).toBeDisabled();
      await settle();
      expect(computeDecision).not.toHaveBeenCalled();
      expect(server.draft()).toMatchObject({ pairs: [], restPlayerId: null });
    });

    test('待つ間に画面を離れたら，組を送らない', async () => {
      const { user, rerender } = await renderWithFirstRound();
      const history = holdMatches();
      await user.click(await findDecideButton());
      await decidingButton();
      // 下書きの Provider は残す（送信の口が残っていても送らないことを確かめる）
      rerender(<MatchesLayout>別の画面</MatchesLayout>);
      expect(screen.queryByRole('button', { name: '決定中...' })).not.toBeInTheDocument();

      history.release();
      await settle();
      expect(computeDecision).not.toHaveBeenCalled();
      expect(server.puts).toEqual([]);
    });

    test('取り直しに失敗したら，警告を出して前回の履歴で決める．次に押して取れたら警告は消える', async () => {
      const { user } = await renderWithFirstRound();
      api.matches = failure;
      await decide(user);
      expect(historyIds()).toEqual(idsOf(FIRST_ROUND));
      expect(screen.getByRole('alert')).toHaveTextContent(MATCH_HISTORY_LOAD_MESSAGES.refreshFailed);

      api.matches = () => jsonRes(TWO_ROUNDS);
      await user.click(await findDecideButton());
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
      await waitFor(() => expect(historyIds()).toEqual(idsOf(TWO_ROUNDS)));
    });
  });
});
