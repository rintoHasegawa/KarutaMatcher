import { Suspense } from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { renderWithAuth } from '@/test-utils/auth';
import { emitDbChange, resetFormShareMock, sentFormShares } from '@/test-utils/realtime';

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
}));

vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

vi.mock('@/lib/api/client', async (importOriginal) => ({
  readApiErrorMessage: (await importOriginal<typeof import('@/lib/api/client')>())
    .readApiErrorMessage,
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

import MatchEditPage from './page';

/** 仕様（Issue #258）: 編集中にほかの人が保存したときの，試合の編集画面の表示 */

const DATE = '2026-04-01';
const HISTORY_PATH = '/o/test-org-id/history';
const ALL_DELETED = 'この試合のペアはすべて削除されています。「ペアを追加」から入力し直せます';

const row = (id: string, player1: number, overrides: Record<string, unknown> = {}) => ({
  id,
  match_no: 1,
  player1_id: `p${player1}`,
  player2_id: `p${player1 + 1}`,
  player1_rank: 'C',
  player2_rank: 'C',
  winner_id: null,
  card_diff: null,
  note: '',
  team_match_id: null,
  ...overrides,
});
const PLAYERS = [
  'アカ',
  'イト',
  'ウミ',
  'エダ',
  'オカ',
  'カワ',
  'キシ',
  'クモ',
  'ケン',
  'コマ',
].map((name, i) => ({
  id: `p${i + 1}`,
  name,
  name_kana: name,
  rank: 'C',
  deleted_at: null,
}));

function res(data: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => data } as Response;
}

let matches: ReturnType<typeof row>[];
let teams: {
  id: string;
  date: string;
  team1_name: string;
  team2_name: string;
  created_at: string;
}[];
let write: (url: string, init: RequestInit) => Response | Promise<Response>;
/** 団体戦の一覧の取得の応答 */
let readTeams: () => Response | Promise<Response>;

const writeUrls = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method)
    .map(([url]) => url);

async function renderPage(role: 'editor' | 'viewer' = 'editor') {
  await act(async () => {
    renderWithAuth(
      <Suspense fallback={null}>
        <MatchEditPage params={Promise.resolve({ date: DATE, matchNo: '1' })} />
      </Suspense>,
      { session: { role } },
    );
  });
}

/** ほかの人の保存を反映する */
async function othersSave(next: typeof matches) {
  matches = next;
  emitDbChange('matches');
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 400)));
}

async function saveWithConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '保存' }));
  await user.click(screen.getAllByRole('button', { name: '保存' })[1]);
}

beforeEach(() => {
  resetFormShareMock();
  push.mockClear();
  replace.mockClear();
  matches = [row('m1', 1)];
  teams = [];
  write = () => res({ success: true });
  readTeams = () => res(teams);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method) return write(url, init);
      if (url.startsWith('/api/matches?')) return res(matches);
      if (url.startsWith('/api/players')) return res(PLAYERS);
      if (url.startsWith('/api/team-matches?')) return readTeams();
      return res([]);
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('viewer は対戦履歴の一覧へ戻され，編集欄は出ず，入力途中の内容も送らない', async () => {
  await renderPage('viewer');
  await waitFor(() => expect(replace).toHaveBeenCalledWith(HISTORY_PATH));
  expect(screen.queryByPlaceholderText('備考')).not.toBeInTheDocument();
  expect(sentFormShares()).toEqual([]);
});

describe('試合が別の試合に替わった', () => {
  test('未保存の入力があれば，編集欄を隠して知らせと「対戦履歴に戻る」だけを出し，確認なしで戻れる', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.type(await screen.findByPlaceholderText('備考'), 'メモ');

    await othersSave([row('m9', 5)]);

    expect(screen.getByRole('alert')).toHaveTextContent(EDIT_CONFLICT_MESSAGES.matchReplaced);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      '対戦履歴に戻る',
    ]);

    await user.click(screen.getByRole('button', { name: '対戦履歴に戻る' }));
    expect(push).toHaveBeenCalledWith(HISTORY_PATH);
    expect(writeUrls()).toEqual([]);
  });

  test('未保存の入力が無ければ，最新の内容をそのまま編集できる', async () => {
    await renderPage();
    await screen.findByPlaceholderText('備考');
    await othersSave([row('m9', 5, { note: '別の試合' })]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'オカ' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('備考')).toHaveValue('別の試合');
  });
});

// 仕様（Issue #414）: 確認を開いた時点の対戦と違っていれば削除しない
describe('「試合を削除」の確認を開いている間に，ほかの人が対戦を変えた', () => {
  const openConfirm = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: '試合を削除' }));
  const confirm = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: '削除' }));

  test('別の試合に替わったら削除せず，削除用の知らせと「対戦履歴に戻る」だけを出す', async () => {
    const user = userEvent.setup();
    await renderPage();
    await screen.findByPlaceholderText('備考');
    await openConfirm(user);
    await othersSave([row('m9', 5)]);
    expect(screen.getByRole('button', { name: 'オカ' })).toBeInTheDocument();

    await confirm(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      EDIT_CONFLICT_MESSAGES.matchReplacedOnDelete,
    );
    expect(writeUrls()).toEqual([]);
    expect(push).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      '対戦履歴に戻る',
    ]);
    await user.click(screen.getByRole('button', { name: '対戦履歴に戻る' }));
    expect(push).toHaveBeenCalledWith(HISTORY_PATH);
  });

  test('キャンセルして開き直せば，今の試合を削除できる', async () => {
    const user = userEvent.setup();
    await renderPage();
    await screen.findByPlaceholderText('備考');
    await openConfirm(user);
    await othersSave([row('m9', 5)]);
    await user.click(screen.getByRole('button', { name: 'キャンセル' }));

    await openConfirm(user);
    await confirm(user);

    await waitFor(() => expect(push).toHaveBeenCalledWith(HISTORY_PATH));
    expect(writeUrls()).toEqual(['/api/matches/m9', '/api/match-rests', '/api/matches/shift']);
  });

  test('ペアが増えたら削除せず，知らせと最新の内容を出し，もう一度押せば削除できる', async () => {
    const user = userEvent.setup();
    await renderPage();
    await screen.findByPlaceholderText('備考');
    await openConfirm(user);
    await othersSave([row('m1', 1), row('m9', 5)]);

    await confirm(user);

    expect(await screen.findByText(EDIT_CONFLICT_MESSAGES.matchChangedOnDelete)).toBeInTheDocument();
    expect(writeUrls()).toEqual([]);
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'オカ' })).toBeInTheDocument();

    await openConfirm(user);
    await confirm(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith(HISTORY_PATH));
    expect(writeUrls()).toEqual([
      '/api/matches/m1',
      '/api/matches/m9',
      '/api/match-rests',
      '/api/matches/shift',
    ]);
  });
});

test('組み合わせの編集中に全ペアが削除されたら，専用の文言を出し，入力を残して保存し直せる', async () => {
  const user = userEvent.setup();
  await renderPage();
  await screen.findByPlaceholderText('備考');
  await user.click(screen.getByRole('button', { name: '対戦を編集' }));
  await user.click(screen.getByRole('button', { name: '休みを設定' }));
  await user.click(screen.getByRole('button', { name: 'ウミ' }));

  await othersSave([]);

  expect(screen.getByText(ALL_DELETED)).toBeInTheDocument();
  expect(screen.queryByText(EDIT_CONFLICT_MESSAGES.matchReplaced)).not.toBeInTheDocument();
  expect(screen.getByText('ウミ')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'ペアを追加' }));
  await user.click(screen.getByRole('button', { name: 'オカ' }));
  await user.click(screen.getByRole('button', { name: 'カワ' }));
  expect(screen.queryByText(ALL_DELETED)).not.toBeInTheDocument();

  await saveWithConfirm(user);
  await waitFor(() => expect(writeUrls()).toEqual(['/api/matches/pairings']));
});

const team = (id: string, team1_name: string, team2_name: string) => ({
  id,
  date: DATE,
  team1_name,
  team2_name,
  created_at: '',
});
const formNameB = () => screen.getByLabelText('チームB の名前');
const submit = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: '変更を保存' }));

/** 東京 vs 大阪（m1・m2）と京都 vs 奈良（m3・m4）がある試合を開く */
async function openTeams() {
  matches = [
    row('m1', 1, { team_match_id: 't1' }),
    row('m2', 3, { team_match_id: 't1' }),
    row('m3', 5, { team_match_id: 't2' }),
    row('m4', 7, { team_match_id: 't2' }),
    row('m5', 9),
  ];
  teams = [team('t1', '東京', '大阪'), team('t2', '京都', '奈良')];
  const user = userEvent.setup();
  await renderPage();
  await screen.findByText('東京 vs 大阪');
  return user;
}

/** 東京 vs 大阪の「変更」を開き，チームB を神戸にする */
async function openForm() {
  const user = await openTeams();
  await user.click(screen.getAllByRole('button', { name: '変更' })[0]);
  await user.clear(formNameB());
  await user.type(formNameB(), '神戸');
  return user;
}

/** t1（東京 vs 大阪）が解除され，ペアが個人戦に戻った状態にする（画面にはまだ届いていない） */
function dissolveT1() {
  teams = teams.filter((t) => t.id !== 't1');
  matches = matches.map((m) => (m.team_match_id === 't1' ? { ...m, team_match_id: null } : m));
}

/** 変更の通知を流し，取り直しが終わるまで待つ */
async function notifyAndSettle(...tables: ('matches' | 'team_matches')[]) {
  for (const table of tables) emitDbChange(table);
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 400)));
}

const expectOnlyNotice = () =>
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
    TEAM_MATCH_MESSAGES.dissolvedByOthers,
  ]);
const expectFormClosed = () =>
  expect(screen.queryByLabelText('チームB の名前')).not.toBeInTheDocument();

// 仕様: 409 で止まってもフォームの入力は残り，次の 1 回で保存できる．その後にさらに別の変更が入れば止まる
describe('団体戦の変更が 409 で止まった', () => {
  const conflict = () => res({ error: TEAM_MATCH_MESSAGES.changedByOthers }, 409);
  const teamWrites = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === 'PUT')
      .map(([url, init]) => [String(url), JSON.parse(init!.body as string)]);

  /** 保存に出した時点で，ほかの人が先に t1 の名前を変え，m2 を外していた */
  async function submitAndConflict(user: ReturnType<typeof userEvent.setup>) {
    write = () => {
      teams = [team('t1', '横浜', '大阪'), teams[1]];
      matches = matches.map((m) => (m.id === 'm2' ? { ...m, team_match_id: null } : m));
      return conflict();
    };
    await submit(user);
    expect(await screen.findByText(TEAM_MATCH_MESSAGES.changedByOthers)).toBeInTheDocument();
    write = () => res({ success: true });
  }

  test('フォームの入力が残って今の内容が出て，次の 1 回で，見た内容を expected にして保存できる', async () => {
    const user = await openForm();
    await submitAndConflict(user);
    expect(screen.getByText('横浜 vs 大阪')).toBeInTheDocument();
    expect(formNameB()).toHaveValue('神戸');
    expect(screen.getByLabelText('チームA の名前')).toHaveValue('東京');

    await submit(user);

    await waitFor(() => expect(screen.queryByLabelText('チームB の名前')).not.toBeInTheDocument());
    expect(teamWrites()).toHaveLength(2);
    expect(teamWrites()[1]).toEqual([
      '/api/team-matches/t1',
      {
        team1Name: '東京',
        team2Name: '神戸',
        matchIds: ['m1', 'm2'],
        expected: { team1Name: '横浜', team2Name: '大阪', matchIds: ['m1'] },
      },
    ]);
    expect(screen.queryByText(TEAM_MATCH_MESSAGES.changedByOthers)).not.toBeInTheDocument();
  });

  test('その後にさらに別の変更が入っていたら，また止めて知らせ，その次で保存できる', async () => {
    const user = await openForm();
    await submitAndConflict(user);
    teams = [team('t1', '千葉', '大阪'), teams[1]];
    emitDbChange('team_matches');
    await screen.findByText('千葉 vs 大阪', undefined, { timeout: 3000 });

    await submit(user);
    expect(teamWrites()).toHaveLength(1);
    expect(
      screen.getByText(TEAM_MATCH_MESSAGES.formChangedByOthers('千葉', '大阪')),
    ).toBeInTheDocument();
    expect(formNameB()).toHaveValue('神戸');

    await submit(user);
    await waitFor(() => expect(teamWrites()).toHaveLength(2));
  });

  // 知らせ（Realtime）が届かない間にほかの人が変えていても，1 回止まった後は今の内容で操作できる
  describe('知らせが届いていない', () => {
    /** 本物の API と同じ判定をする: 団体戦が無ければ 404，見ていた内容と違えば 409，ペアの指定だけが合わなければ 400 */
    beforeEach(() => {
      write = (url, init) => {
        const id = url.split('/').at(-1);
        const now = teams.find((t) => t.id === id);
        if (!now) return res({ error: TEAM_MATCH_MESSAGES.notFound }, 404);
        const { matchIds, expected } = JSON.parse(init.body as string);
        const flat = (name1: string, name2: string, ids: string[]) =>
          JSON.stringify([name1, name2, [...ids].sort()]);
        const currentIds = matches.filter((m) => m.team_match_id === id).map((m) => m.id);
        const isChanged =
          flat(expected.team1Name, expected.team2Name, expected.matchIds) !==
          flat(now.team1_name, now.team2_name, currentIds);
        if (isChanged) return conflict();
        const canInclude = (matchId: string) =>
          matches.some(
            (m) => m.id === matchId && (m.team_match_id === null || m.team_match_id === id),
          );
        if (!matchIds.every(canInclude))
          return res({ error: TEAM_MATCH_MESSAGES.invalidPairs }, 400);
        return res({ success: true });
      };
    });

    const expectSaved = async (matchIds: string[]) => {
      await waitFor(() =>
        expect(screen.queryByLabelText('チームB の名前')).not.toBeInTheDocument(),
      );
      expect(teamWrites()).toHaveLength(2);
      expect(teamWrites()[1][1]).toEqual({
        team1Name: '東京',
        team2Name: '神戸',
        matchIds,
        expected: { team1Name: '東京', team2Name: '大阪', matchIds },
      });
    };

    test('含めていたペアが削除されていたら，止めて今の内容を出し，次の 1 回で保存できる', async () => {
      const user = await openForm();
      expect(screen.getByRole('checkbox', { name: 'ウミ vs エダ' })).toBeChecked();
      matches = matches.filter((m) => m.id !== 'm2');

      await submit(user);
      expect(await screen.findByText(TEAM_MATCH_MESSAGES.changedByOthers)).toBeInTheDocument();
      expect(screen.queryByRole('checkbox', { name: 'ウミ vs エダ' })).not.toBeInTheDocument();
      expect(formNameB()).toHaveValue('神戸');

      await submit(user);
      await expectSaved(['m1']);
    });

    test('足すつもりの個人戦のペアが削除されていたら，止めて今の内容を出し，次の 1 回で保存できる', async () => {
      const user = await openForm();
      await user.click(screen.getByRole('checkbox', { name: 'ケン vs コマ' }));
      matches = matches.filter((m) => m.id !== 'm5');

      await submit(user);
      expect(await screen.findByText(TEAM_MATCH_MESSAGES.invalidPairs)).toBeInTheDocument();
      expect(teamWrites()[0][1].matchIds).toEqual(['m1', 'm2', 'm5']);
      expect(screen.queryByRole('checkbox', { name: 'ケン vs コマ' })).not.toBeInTheDocument();
      expect(formNameB()).toHaveValue('神戸');

      await submit(user);
      await expectSaved(['m1', 'm2']);
    });

    test('団体戦が解除されていたら，フォームを閉じて知らせ，今の内容を出す', async () => {
      const user = await openForm();
      dissolveT1();

      await submit(user);
      expect(await screen.findByText(TEAM_MATCH_MESSAGES.dissolvedByOthers)).toBeInTheDocument();
      expectOnlyNotice();
      expect(screen.queryByText(TEAM_MATCH_MESSAGES.notFound)).not.toBeInTheDocument();
      expectFormClosed();
      expect(screen.queryByText('東京 vs 大阪')).not.toBeInTheDocument();
      expect(screen.getByText('京都 vs 奈良')).toBeInTheDocument();
      expect(teamWrites()).toHaveLength(1);

      // 外れたペアは個人戦として選べる
      await user.click(screen.getByRole('button', { name: '団体戦を作る' }));
      for (const name of ['アカ vs イト', 'ウミ vs エダ'])
        expect(screen.getByRole('checkbox', { name })).not.toBeChecked();
    });
  });

  test('別の団体戦の 409 では，開いているフォームの団体戦の変更を確認済みにしない', async () => {
    const user = await openForm();
    // t2 のペアを外す操作が 409 になり，その取り直しで t1 の変更も画面に入る
    write = () => {
      teams = [team('t1', '横浜', '大阪'), team('t2', '京都', '滋賀')];
      return conflict();
    };
    const t2Row = screen.getByRole('button', { name: 'オカ' }).closest('tr') as HTMLElement;
    await user.click(within(t2Row).getByRole('button', { name: '団体戦から外す' }));
    await screen.findByText('横浜 vs 大阪');
    expect(teamWrites().map(([url]) => url)).toEqual(['/api/team-matches/t2']);

    write = () => res({ success: true });
    await submit(user);
    expect(teamWrites()).toHaveLength(1);
    expect(
      screen.getByText(TEAM_MATCH_MESSAGES.formChangedByOthers('横浜', '大阪')),
    ).toBeInTheDocument();
  });
});

// 仕様（Issue #391）: 変更・ペアの追加をしている間にほかの人が解除したら，フォームを閉じて知らせる．自分の解除は知らせない
describe('団体戦の変更中に，その団体戦が解除された', () => {
  /** 書き込みの応答を止め，後から応答する関数を返す */
  function holdWrite() {
    const { promise, resolve } = Promise.withResolvers<Response>();
    write = () => promise;
    return resolve;
  }

  /** 「変更」のフォームを開いたまま，t1 の「団体戦を解除」を確定する */
  async function dissolveByMyself(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getAllByRole('button', { name: '団体戦を解除' })[0]);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '解除' }),
    );
  }

  test('ほかの人の解除が届いたら，フォームを閉じて知らせ，そのまま新しい団体戦を作れる', async () => {
    const user = await openForm();
    dissolveT1();
    await notifyAndSettle('matches', 'team_matches');

    expectOnlyNotice();
    expectFormClosed();
    expect(writeUrls()).toEqual([]);

    await user.click(screen.getByRole('button', { name: '団体戦を作る' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'アカ vs イト' }));
    write = () => {
      teams = [...teams, team('t3', 'チームA', 'チームB')];
      matches = matches.map((m) => (m.id === 'm1' ? row('m1', 1, { team_match_id: 't3' }) : m));
      return res({ id: 't3' }, 201);
    };
    await user.click(screen.getByRole('button', { name: '団体戦を作る' }));

    expect(await screen.findByText('チームA vs チームB')).toBeInTheDocument();
    expect(writeUrls()).toEqual(['/api/team-matches']);
    expectFormClosed();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('ペアの追加中でも，閉じて知らせる', async () => {
    const user = await openTeams();
    await user.click(screen.getAllByRole('button', { name: 'ペアを追加' })[0]);
    await user.click(screen.getByRole('checkbox', { name: 'ケン vs コマ' }));
    dissolveT1();
    await notifyAndSettle('matches', 'team_matches');

    expectOnlyNotice();
    expect(screen.queryByRole('button', { name: '追加する' })).not.toBeInTheDocument();
  });

  test('ペアだけが先に外れて届いても閉じず，一覧から消えたときに閉じて知らせる', async () => {
    await openForm();
    const before = teams;
    dissolveT1();
    const after = teams;
    teams = before;
    await notifyAndSettle('matches');
    expect(formNameB()).toHaveValue('神戸');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    teams = after;
    await notifyAndSettle('team_matches');
    expectFormClosed();
    expectOnlyNotice();
  });

  test.each<[string, () => Response | Promise<Response>]>([
    ['500', () => res({ error: 'x' }, 500)],
    ['通信エラー', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['配列でない応答', () => res({ success: true })],
  ])('一覧の取得の失敗（%s）では閉じず，入力を残す', async (_label, failed) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await openForm();
    readTeams = failed;
    await notifyAndSettle('team_matches');

    expect(spy).toHaveBeenCalled();
    expect(formNameB()).toHaveValue('神戸');
    expect(screen.getByText('東京 vs 大阪')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('保存が 404 で，その後の取り直しに失敗しても，フォームを閉じて知らせる', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = await openForm();
    readTeams = () => res({ error: 'x' }, 500);
    write = () => res({ error: TEAM_MATCH_MESSAGES.notFound }, 404);
    await submit(user);

    await screen.findByText(TEAM_MATCH_MESSAGES.dissolvedByOthers);
    expectOnlyNotice();
    expectFormClosed();
    expect(screen.queryByText('東京 vs 大阪')).not.toBeInTheDocument();
  });

  test('保存の応答より先に解除が届き，その後に 404 が返っても，知らせは 1 つだけ', async () => {
    const user = await openForm();
    const respond = holdWrite();
    await submit(user);
    dissolveT1();
    await notifyAndSettle('matches', 'team_matches');
    expectOnlyNotice();

    await act(async () => respond(res({ error: TEAM_MATCH_MESSAGES.notFound }, 404)));
    await waitFor(() => expect(screen.getByRole('button', { name: '団体戦を作る' })).toBeEnabled());
    expectOnlyNotice();
    expectFormClosed();
  });

  test('前の操作のエラーは知らせと並べず，「団体戦を作る」を押した後も戻らない', async () => {
    const user = await openForm();
    write = () => res({ error: '更新できません' }, 500);
    await submit(user);
    expect(await screen.findByText('更新できません')).toBeInTheDocument();
    dissolveT1();
    await notifyAndSettle('matches', 'team_matches');
    expectOnlyNotice();

    await user.click(screen.getByRole('button', { name: '団体戦を作る' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'キャンセル' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('自分で解除したときは，応答の前に一覧から消えても，応答の後に知らせが届いても，フォームだけ閉じる', async () => {
    const user = await openForm();
    const respond = holdWrite();
    await dissolveByMyself(user);
    dissolveT1();
    await notifyAndSettle('matches', 'team_matches');
    expectFormClosed();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => respond(res({ success: true })));
    await waitFor(() => expect(screen.getByRole('button', { name: '団体戦を作る' })).toBeEnabled());
    await notifyAndSettle('matches', 'team_matches');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('東京 vs 大阪')).not.toBeInTheDocument();
  });

  test('自分の解除の応答で初めて一覧から消えるときも，知らせずに閉じる', async () => {
    const user = await openForm();
    write = () => {
      dissolveT1();
      return res({ success: true });
    };
    await dissolveByMyself(user);
    await waitFor(() => expect(screen.queryByText('東京 vs 大阪')).not.toBeInTheDocument());
    await screen.findByText('京都 vs 奈良');
    expectFormClosed();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test.each([
    ['取り直せた', false],
    ['取り直しに失敗した', true],
  ])(
    '自分が解除する前にほかの人が解除していた（404．%s）なら，成功として扱い，何も知らせずに閉じる',
    async (_label, refetchFails) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const user = await openForm();
      dissolveT1();
      if (refetchFails) readTeams = () => res({ error: 'x' }, 500);
      write = () => res({ error: TEAM_MATCH_MESSAGES.notFound }, 404);
      await dissolveByMyself(user);

      await waitFor(expectFormClosed);
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '団体戦を作る' })).toBeEnabled(),
      );
      expect(screen.queryByText('東京 vs 大阪')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    },
  );

  test('最後のペアを外して解除になったときは，応答の前に一覧から消えても知らせない', async () => {
    const user = await openForm();
    matches = matches.filter((m) => m.id !== 'm2');
    await notifyAndSettle('matches');
    const respond = holdWrite();
    const row1 = screen.getByRole('button', { name: 'アカ' }).closest('tr') as HTMLElement;
    await user.click(within(row1).getByRole('button', { name: '団体戦から外す' }));
    expect(writeUrls()).toEqual(['/api/team-matches/t1']);
    dissolveT1();
    await notifyAndSettle('matches', 'team_matches');
    expectFormClosed();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => respond(res({ success: true })));
    await waitFor(() => expect(screen.getByRole('button', { name: '団体戦を作る' })).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // 最後のペアを削除すると団体戦も消える（SPEC_01）．消したのは自分なので「ほかの人が解除した」とは知らせない
  describe('「対戦を編集」で，変更中の団体戦のペアを自分が削除して保存した', () => {
    const deletePairs = async (user: ReturnType<typeof userEvent.setup>, names: string[]) => {
      await user.click(screen.getByRole('button', { name: '対戦を編集' }));
      for (const name of names) {
        const pairRow = screen.getByRole('button', { name }).closest('tr') as HTMLElement;
        await user.click(within(pairRow).getByRole('button', { name: /削除/ }));
      }
    };
    const removeT1 = () => {
      teams = teams.filter((t) => t.id !== 't1');
      matches = matches.filter((m) => m.team_match_id !== 't1');
    };

    test('全部のペアを削除して団体戦が消えたら，知らせずに閉じる', async () => {
      const user = await openForm();
      await deletePairs(user, ['アカ', 'ウミ']);
      write = () => {
        removeT1();
        return res({ success: true });
      };
      await saveWithConfirm(user);
      await waitFor(() => expect(writeUrls()).toEqual(['/api/matches/pairings']));
      await notifyAndSettle('matches', 'team_matches');

      await waitFor(expectFormClosed);
      expect(screen.queryByText(TEAM_MATCH_MESSAGES.dissolvedByOthers)).not.toBeInTheDocument();
    });

    test('保存の応答より先に一覧から消えても，知らせずに閉じる', async () => {
      const user = await openForm();
      await deletePairs(user, ['アカ', 'ウミ']);
      const respond = holdWrite();
      await saveWithConfirm(user);
      await waitFor(() => expect(writeUrls()).toEqual(['/api/matches/pairings']));
      removeT1();
      await notifyAndSettle('matches', 'team_matches');
      expectFormClosed();
      expect(screen.queryByText(TEAM_MATCH_MESSAGES.dissolvedByOthers)).not.toBeInTheDocument();

      await act(async () => respond(res({ success: true })));
      expect(await screen.findByText('保存しました')).toBeInTheDocument();
      expect(screen.queryByText(TEAM_MATCH_MESSAGES.dissolvedByOthers)).not.toBeInTheDocument();
    });

    test('保存に失敗した後に，ほかの人が解除したら知らせる', async () => {
      const user = await openForm();
      await deletePairs(user, ['アカ', 'ウミ']);
      write = () => res({ error: '保存できません' }, 500);
      await saveWithConfirm(user);
      expect(await screen.findByText('保存できません')).toBeInTheDocument();

      dissolveT1();
      await notifyAndSettle('matches', 'team_matches');
      expect(await screen.findByText(TEAM_MATCH_MESSAGES.dissolvedByOthers)).toBeInTheDocument();
      expectFormClosed();
    });

    test('一部のペアだけを削除した後に，ほかの人が解除したら知らせる', async () => {
      const user = await openForm();
      await deletePairs(user, ['アカ']);
      write = () => {
        matches = matches.filter((m) => m.id !== 'm1');
        return res({ success: true });
      };
      await saveWithConfirm(user);
      expect(await screen.findByText('保存しました')).toBeInTheDocument();

      dissolveT1();
      await notifyAndSettle('matches', 'team_matches');
      expect(await screen.findByText(TEAM_MATCH_MESSAGES.dissolvedByOthers)).toBeInTheDocument();
    });
  });

  test('自分の解除が失敗した後に，ほかの人が解除したら知らせる', async () => {
    const user = await openForm();
    write = () => res({ error: '解除できません' }, 500);
    await dissolveByMyself(user);
    expect(await screen.findByText('解除できません')).toBeInTheDocument();
    expect(formNameB()).toHaveValue('神戸');

    dissolveT1();
    await notifyAndSettle('matches', 'team_matches');
    expectOnlyNotice();
    expectFormClosed();
  });
});

test('結果の保存がぶつかったら，知らせと欄ごとの保存済みの内容を出し，「保存して戻る」でも戻らない', async () => {
  const user = userEvent.setup();
  await renderPage();
  await user.type(await screen.findByPlaceholderText('備考'), 'メモ');
  matches = [row('m1', 1, { note: '相手' })];
  write = () => res({ error: 'x', conflicts: [{ id: 'm1', field: 'note', current: '相手' }] }, 409);

  await user.click(screen.getByRole('button', { name: /対戦履歴に戻る/ }));
  await user.click(screen.getByRole('button', { name: '保存して戻る' }));

  expect(await screen.findByText('保存済みの内容: 相手')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(EDIT_CONFLICT_MESSAGES.notSaved);
  expect(screen.getByPlaceholderText('備考')).toHaveValue('メモ');
  expect(push).not.toHaveBeenCalled();

  write = () => res({ success: true });
  await saveWithConfirm(user);
  expect(await screen.findByText('保存しました')).toBeInTheDocument();
  expect(screen.queryByText('保存済みの内容: 相手')).not.toBeInTheDocument();
});
