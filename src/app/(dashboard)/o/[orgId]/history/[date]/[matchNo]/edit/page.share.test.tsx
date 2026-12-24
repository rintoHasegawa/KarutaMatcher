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
let write: (url: string, init: RequestInit) => Response;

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
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method) return write(url, init);
      if (url.startsWith('/api/matches?')) return res(matches);
      if (url.startsWith('/api/players')) return res(PLAYERS);
      if (url.startsWith('/api/team-matches?')) return res(teams);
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

// 仕様: 409 で止まってもフォームの入力は残り，次の 1 回で保存できる．その後にさらに別の変更が入れば止まる
describe('団体戦の変更が 409 で止まった', () => {
  const team = (id: string, team1_name: string, team2_name: string) => ({
    id,
    date: DATE,
    team1_name,
    team2_name,
    created_at: '',
  });
  const conflict = () => res({ error: TEAM_MATCH_MESSAGES.changedByOthers }, 409);
  const formNameB = () => screen.getByLabelText('チームB の名前');
  const submit = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: '変更を保存' }));
  const teamWrites = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === 'PUT')
      .map(([url, init]) => [String(url), JSON.parse(init!.body as string)]);

  /** 東京 vs 大阪（m1・m2）の「変更」を開き，チームB を神戸にする */
  async function openForm() {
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
    await user.click(screen.getAllByRole('button', { name: '変更' })[0]);
    await user.clear(formNameB());
    await user.type(formNameB(), '神戸');
    return user;
  }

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

    test('団体戦が解除されていたら，止めて今の内容を出し，入力は残る', async () => {
      const user = await openForm();
      teams = [teams[1]];
      matches = matches.map((m) => (m.team_match_id === 't1' ? { ...m, team_match_id: null } : m));

      await submit(user);
      expect(await screen.findByText(TEAM_MATCH_MESSAGES.notFound)).toBeInTheDocument();
      expect(screen.queryByText('東京 vs 大阪')).not.toBeInTheDocument();
      expect(screen.getByText('京都 vs 奈良')).toBeInTheDocument();
      expect(screen.getByLabelText('チームA の名前')).toHaveValue('東京');
      expect(formNameB()).toHaveValue('神戸');
      for (const name of ['アカ vs イト', 'ウミ vs エダ'])
        expect(screen.getByRole('checkbox', { name })).toBeChecked();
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
