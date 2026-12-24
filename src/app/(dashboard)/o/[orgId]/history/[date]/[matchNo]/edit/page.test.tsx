import { Suspense } from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { renderWithAuth } from '@/test-utils/auth';

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
}));

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは呼び出し内容の検証が目的のため、
// グローバル fetch へ引数をそのまま透過する（x-org-id 付与は src/lib/api/client.test.ts で検証する）
vi.mock('@/lib/api/client', async (importOriginal) => ({
  readApiErrorMessage: (await importOriginal<typeof import('@/lib/api/client')>()).readApiErrorMessage,
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

import MatchEditPage from './page';

/**
 * 仕様（SPEC_01「フォーム送信の二重送信防止」/ Issue #95）:
 * 作成・更新を行ってから画面遷移する経路では，失敗時は遷移せず再送信できる状態に戻す．
 * - 離脱確認の「保存して戻る」: 保存に成功した時だけ対戦履歴へ戻る
 * - モード切替確認の「保存して切替」: 保存に成功した時だけモードを切り替える（承認済みの挙動変更）
 * - 試合削除: 削除に成功した時だけ対戦履歴へ戻る
 */

const DATE = '2026-04-01';
const MATCH_NO = '1';
const HISTORY_PATH = '/o/test-org-id/history';

const MATCHES = [
  {
    id: 'm1',
    date: DATE,
    match_no: 1,
    player1_id: 'p1',
    player2_id: 'p2',
    player1_rank: 'C',
    player2_rank: 'C',
    winner_id: null,
    card_diff: null,
    note: '',
  },
];
const PLAYERS = [
  { id: 'p1', name: 'アカ', name_kana: 'アカ', rank: 'C', deleted_at: null },
  { id: 'p2', name: 'イト', name_kana: 'イト', rank: 'C', deleted_at: null },
];

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function ngRes(error: string) {
  return { ok: false, status: 500, json: async () => ({ error }) } as Response;
}

/**
 * 画面表示に必要な GET を仕込み，結果の保存と対戦の削除は引数どおりに応答する
 * @param write - PUT /api/matches/results・DELETE /api/matches/m1 の応答
 */
function setupFetch(write: () => Promise<Response> = () => Promise.resolve(okRes({ success: true }))) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.startsWith('/api/matches?')) return Promise.resolve(okRes(MATCHES));
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(PLAYERS));
    if (path.startsWith('/api/match-rests')) return Promise.resolve(okRes([]));
    if (path === '/api/matches/results' && init?.method === 'PUT') return write();
    if (path === '/api/matches/m1' && init?.method === 'DELETE') return write();
    return Promise.resolve(okRes({ success: true }));
  });
  return fetchMock;
}

function writeCount(method: string, path = '/api/matches/m1') {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url) === path && (init as RequestInit | undefined)?.method === method,
  ).length;
}

async function renderPage() {
  const params = Promise.resolve({ date: DATE, matchNo: MATCH_NO });
  await act(async () => {
    renderWithAuth(
      <Suspense fallback={null}>
        <MatchEditPage params={params} />
      </Suspense>,
    );
  });
  await waitFor(() => expect(screen.getByPlaceholderText('備考')).toBeInTheDocument());
}

/** 結果を未保存の状態で変更する */
async function makeResultChange(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByPlaceholderText('備考'), 'メモ');
}

describe('MatchEditPage: 保存・削除の失敗時の遷移', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    push.mockClear();
    replace.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('離脱確認の「保存して戻る」', () => {
    test('保存に成功すると対戦履歴へ 1 回だけ遷移する', async () => {
      setupFetch();
      const user = userEvent.setup();
      await renderPage();
      await makeResultChange(user);

      await user.click(screen.getByRole('button', { name: /対戦履歴に戻る/ }));
      await user.click(screen.getByRole('button', { name: '保存して戻る' }));

      await waitFor(() => expect(push).toHaveBeenCalledWith(HISTORY_PATH));
      expect(push).toHaveBeenCalledTimes(1);
      expect(writeCount('PUT', '/api/matches/results')).toBe(1);
    });

    test('成功後の遷移待ちの間は保存中のまま（保存ボタンが無効）', async () => {
      setupFetch();
      const user = userEvent.setup();
      await renderPage();
      await makeResultChange(user);

      await user.click(screen.getByRole('button', { name: /対戦履歴に戻る/ }));
      await user.click(screen.getByRole('button', { name: '保存して戻る' }));
      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));

      expect(screen.getByRole('button', { name: '保存中...' })).toBeDisabled();
    });

    test('保存に失敗すると遷移せず，エラーを表示して再送信できる状態に戻る', async () => {
      setupFetch(() => Promise.resolve(ngRes('更新できません')));
      const user = userEvent.setup();
      await renderPage();
      await makeResultChange(user);

      await user.click(screen.getByRole('button', { name: /対戦履歴に戻る/ }));
      await user.click(screen.getByRole('button', { name: '保存して戻る' }));

      await waitFor(() => expect(screen.getByText('更新できません')).toBeInTheDocument());
      expect(push).not.toHaveBeenCalled();
      // 未保存の変更は残り，保存ボタンは再び押せる
      expect(screen.getByPlaceholderText('備考')).toHaveValue('メモ');
      expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();
    });

    test('通信エラーでも遷移しない', async () => {
      setupFetch(() => Promise.reject(new Error('network down')));
      const user = userEvent.setup();
      await renderPage();
      await makeResultChange(user);

      await user.click(screen.getByRole('button', { name: /対戦履歴に戻る/ }));
      await user.click(screen.getByRole('button', { name: '保存して戻る' }));

      await waitFor(() => expect(screen.getByText('network down')).toBeInTheDocument());
      expect(push).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();
    });
  });

  describe('モード切替確認の「保存して切替」', () => {
    test('保存に成功すると対戦編集モードへ切り替わる', async () => {
      setupFetch();
      const user = userEvent.setup();
      await renderPage();
      await makeResultChange(user);

      await user.click(screen.getByRole('button', { name: '対戦を編集' }));
      await user.click(screen.getByRole('button', { name: '保存して切替' }));

      await waitFor(() => expect(screen.getAllByRole('button', { name: 'ペアを削除' }).length).toBeGreaterThan(0));
      expect(screen.queryByPlaceholderText('備考')).not.toBeInTheDocument();
      expect(writeCount('PUT', '/api/matches/results')).toBe(1);
    });

    test('保存に失敗するとモードを切り替えず，未保存の変更とエラーを残す', async () => {
      setupFetch(() => Promise.resolve(ngRes('更新できません')));
      const user = userEvent.setup();
      await renderPage();
      await makeResultChange(user);

      await user.click(screen.getByRole('button', { name: '対戦を編集' }));
      await user.click(screen.getByRole('button', { name: '保存して切替' }));

      await waitFor(() => expect(screen.getByText('更新できません')).toBeInTheDocument());
      expect(screen.getByPlaceholderText('備考')).toHaveValue('メモ');
      expect(screen.queryByRole('button', { name: 'ペアを削除' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();
    });
  });

  describe('試合削除', () => {
    async function confirmDelete(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: '試合を削除' }));
      await user.click(screen.getByRole('button', { name: '削除' }));
    }

    test('削除に成功すると対戦履歴へ遷移する', async () => {
      setupFetch();
      const user = userEvent.setup();
      await renderPage();

      await confirmDelete(user);

      await waitFor(() => expect(push).toHaveBeenCalledWith(HISTORY_PATH));
      expect(writeCount('DELETE')).toBe(1);
    });

    test('削除に失敗すると遷移せず，エラーを表示して再実行できる状態に戻る', async () => {
      setupFetch(() => Promise.resolve(ngRes('削除できません')));
      const user = userEvent.setup();
      await renderPage();

      await confirmDelete(user);

      await waitFor(() => expect(screen.getByText('削除できません')).toBeInTheDocument());
      expect(push).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: '試合を削除' })).toBeEnabled();
    });

    test('通信エラーでも遷移しない', async () => {
      setupFetch(() => Promise.reject(new Error('network down')));
      const user = userEvent.setup();
      await renderPage();

      await confirmDelete(user);

      await waitFor(() => expect(screen.getByText('network down')).toBeInTheDocument());
      expect(push).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: '試合を削除' })).toBeEnabled();
    });
  });
});

// Issue #207: 試合の編集画面の団体戦の欄
describe('MatchEditPage: 団体戦', () => {
  const TEAM = { id: 't1', date: DATE, team1_name: '東京', team2_name: '大阪', created_at: '2026-04-01T00:00:00Z' };
  const TEAM_MATCHES = [
    { ...MATCHES[0], id: 'm1', team_match_id: 't1' },
    { ...MATCHES[0], id: 'm2', player1_id: 'p3', player2_id: 'p4', team_match_id: null },
  ];
  const TEAM_PLAYERS = [
    ...PLAYERS,
    { id: 'p3', name: 'ウミ', name_kana: 'ウミ', rank: 'C', deleted_at: null },
    { id: 'p4', name: 'エダ', name_kana: 'エダ', rank: 'C', deleted_at: null },
  ];

  function setupTeamFetch() {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => {
      const path = String(url);
      if (path.startsWith('/api/matches?')) return Promise.resolve(okRes(TEAM_MATCHES));
      if (path.startsWith('/api/players')) return Promise.resolve(okRes(TEAM_PLAYERS));
      if (path.startsWith('/api/match-rests')) return Promise.resolve(okRes([]));
      if (path.startsWith('/api/team-matches?')) return Promise.resolve(okRes([TEAM]));
      return Promise.resolve(okRes({ success: true }));
    });
    return fetchMock;
  }

  /** ペアが 2 組あるため renderPage（備考欄が 1 つの前提）は使わない */
  async function renderTeamPage() {
    const params = Promise.resolve({ date: DATE, matchNo: MATCH_NO });
    await act(async () => {
      renderWithAuth(
        <Suspense fallback={null}>
          <MatchEditPage params={params} />
        </Suspense>,
      );
    });
    await waitFor(() => expect(screen.getAllByPlaceholderText('備考').length).toBeGreaterThan(0));
  }

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('「結果を編集」では団体戦のペアは団体戦の欄にだけ出し，下の表は個人戦だけ', async () => {
    setupTeamFetch();
    await renderTeamPage();
    await waitFor(() => expect(screen.getByText('東京 vs 大阪')).toBeInTheDocument());

    // 結果の入力行（備考欄）はペアの数だけ（2 か所に出さない）
    expect(screen.getAllByPlaceholderText('備考')).toHaveLength(2);
    expect(screen.getByText('個人戦（1組）')).toBeInTheDocument();
  });

  test('未保存の変更がある間は団体戦の操作が無効', async () => {
    setupTeamFetch();
    const user = userEvent.setup();
    await renderTeamPage();
    await waitFor(() => expect(screen.getByText('東京 vs 大阪')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '団体戦を解除' })).toBeEnabled();

    await user.type(screen.getAllByPlaceholderText('備考')[1], 'メモ');

    expect(screen.getByText(/団体戦を変更する前に/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '団体戦を解除' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '左右を入れ替え' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '団体戦から外す' })).toBeDisabled();
  });

  test('左右を入れ替えると { swap_sides: true } だけを PUT /api/matches/[id] に送る', async () => {
    const fetchMock = setupTeamFetch();
    const user = userEvent.setup();
    await renderTeamPage();
    await waitFor(() => expect(screen.getByText('東京 vs 大阪')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: '左右を入れ替え' }));

    await waitFor(() => expect(writeCount('PUT')).toBe(1));
    const call = fetchMock.mock.calls.find(([url, init]) => String(url) === '/api/matches/m1' && (init as RequestInit)?.method === 'PUT');
    expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual({ swap_sides: true });
  });

  test('最後の 1 組を外すと団体戦を DELETE する', async () => {
    const fetchMock = setupTeamFetch();
    const user = userEvent.setup();
    await renderTeamPage();
    await waitFor(() => expect(screen.getByText('東京 vs 大阪')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: '団体戦から外す' }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/team-matches/t1' && (init as RequestInit)?.method === 'DELETE',
        ),
      ).toBe(true),
    );
  });
});

// Issue #225・#226: 団体戦のペアと個人戦のペアをまたぐ編集
describe('MatchEditPage: 団体戦と個人戦をまたぐ編集', () => {
  const TEAM1 = { id: 't1', date: DATE, team1_name: '東京', team2_name: '大阪', created_at: '2026-04-01T00:00:00Z' };
  const TEAM2 = { ...TEAM1, id: 't2', team1_name: '京都', team2_name: '奈良' };
  const NAMES = ['アカ', 'イト', 'ウミ', 'エダ', 'オカ', 'カワ', 'キシ', 'クモ', 'ケン', 'コマ'];
  const ALL_PLAYERS = NAMES.map((name, i) => ({ ...PLAYERS[0], id: `p${i + 1}`, name, name_kana: name }));

  function pair(id: string, player1: number, teamId: string | null) {
    return { ...MATCHES[0], id, player1_id: `p${player1}`, player2_id: `p${player1 + 1}`, team_match_id: teamId };
  }
  /** t1: アカ-イト・ウミ-エダ，t2: オカ-カワ，個人戦: キシ-クモ（ケン・コマは空き） */
  const M1 = pair('m1', 1, 't1');
  const M2 = pair('m2', 3, 't1');
  const M3 = pair('m3', 5, 't2');
  const M4 = pair('m4', 7, null);
  const MIXED = [M1, M2, M3, M4];

  /** 書き込み（GET 以外）の応答だけ差し替えられる */
  async function renderEdit(
    matches: typeof MIXED,
    write: () => Promise<Response> = () => Promise.resolve(okRes({ success: true })),
  ) {
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method) return write();
      if (url.startsWith('/api/matches?')) return Promise.resolve(okRes(matches));
      if (url.startsWith('/api/players')) return Promise.resolve(okRes(ALL_PLAYERS));
      if (url.startsWith('/api/team-matches?')) return Promise.resolve(okRes([TEAM1, TEAM2]));
      return Promise.resolve(okRes([]));
    });
    const params = Promise.resolve({ date: DATE, matchNo: MATCH_NO });
    await act(async () => {
      renderWithAuth(
        <Suspense fallback={null}>
          <MatchEditPage params={params} />
        </Suspense>,
      );
    });
    await waitFor(() => expect(screen.getAllByPlaceholderText('備考')).toHaveLength(matches.length));
    if (matches.some((m) => m.team_match_id)) await screen.findByText('東京 vs 大阪');
  }

  /** 書き込みの API 呼び出しを [メソッド, URL, 本文] で返す */
  function writes() {
    return (fetch as ReturnType<typeof vi.fn>).mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method)
      .map(([url, init]) => [init.method, url, init.body ? JSON.parse(init.body) : undefined]);
  }

  /** setData した値を getData・types で読める dataTransfer（jsdom には無い） */
  function createDataTransfer() {
    const data = new Map<string, string>();
    return {
      get types() {
        return [...data.keys()];
      },
      setData: (type: string, value: string) => void data.set(type, value),
      getData: (type: string) => data.get(type) ?? '',
      setDragImage: vi.fn(),
      effectAllowed: '',
      dropEffect: '',
    };
  }

  function drag(source: HTMLElement, target: HTMLElement) {
    const dataTransfer = createDataTransfer();
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
  }

  const player = (name: string) => screen.getByRole('button', { name });
  const handleOf = (name: string) =>
    within(player(name).closest('[data-pair-card]') as HTMLElement).getByLabelText('ペアを移動する取っ手');
  const inTeamPanel = (el: HTMLElement) => el.closest('section') !== null;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('対戦を編集', () => {
    async function renderPairing(matches: typeof MIXED) {
      const user = userEvent.setup();
      await renderEdit(matches);
      await user.click(screen.getByRole('button', { name: '対戦を編集' }));
      return user;
    }

    async function save(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: '保存' }));
      // 確認ダイアログの「保存」は画面の「保存」の後に出る
      await user.click(screen.getAllByRole('button', { name: '保存' })[1]);
    }

    /** MIXED のペアを編集して保存したときの本文（組み合わせは 1 回の PUT で全部送る．相手が変わったペアの結果は API が消す） */
    const pairingBody = (updates: { id: string; player1Id: string; player2Id: string }[]) => ({
      date: DATE,
      matchNo: 1,
      expected: {
        pairs: { m1: ['p1', 'p2'], m2: ['p3', 'p4'], m3: ['p5', 'p6'], m4: ['p7', 'p8'] },
        restPlayerId: null,
      },
      deletes: [],
      updates,
      inserts: [],
      restPlayerId: null,
    });

    test('団体戦のペアはその団体戦の枠の中だけ，残りは個人戦の表だけに出る', async () => {
      await renderPairing(MIXED);

      const tableOf = (name: string) => player(name).closest('table');
      expect(['アカ', 'ウミ', 'オカ', 'キシ'].map((name) => inTeamPanel(player(name)))).toEqual([true, true, true, false]);
      expect(tableOf('アカ')).toBe(tableOf('ウミ'));
      expect(tableOf('オカ')).not.toBe(tableOf('アカ'));
    });

    test.each([
      ['クリック', async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(player('アカ'));
        await user.click(player('クモ'));
      }],
      ['ドラッグ', async () => drag(player('アカ'), player('クモ'))],
    ])('団体戦と個人戦の選手を%sで入れ替えて保存できる', async (_, swap) => {
      const user = await renderPairing(MIXED);

      await swap(user);
      expect(inTeamPanel(player('クモ'))).toBe(true);
      expect(inTeamPanel(player('アカ'))).toBe(false);
      await save(user);

      await waitFor(() =>
        expect(writes()).toEqual([
          [
            'PUT',
            '/api/matches/pairings',
            pairingBody([
              { id: 'm1', player1Id: 'p8', player2Id: 'p2' },
              { id: 'm4', player1Id: 'p7', player2Id: 'p1' },
            ]),
          ],
        ]),
      );
    });

    test('別の団体戦の間でも選手を入れ替えて保存できる', async () => {
      const user = await renderPairing(MIXED);

      drag(player('アカ'), player('オカ'));
      await save(user);

      await waitFor(() =>
        expect(writes()).toEqual([
          [
            'PUT',
            '/api/matches/pairings',
            pairingBody([
              { id: 'm1', player1Id: 'p5', player2Id: 'p2' },
              { id: 'm3', player1Id: 'p1', player2Id: 'p6' },
            ]),
          ],
        ]),
      );
    });

    test('全ペアが団体戦でも，追加したペアは個人戦の表に出て，休みと一緒に保存できる', async () => {
      const user = await renderPairing([M1, M2]);
      expect(screen.getByText(TEAM_MATCH_MESSAGES.noIndividualPairs)).toBeInTheDocument();

      // 団体戦の欄にも同名のボタンがあるため，個人戦の側を選ぶ
      const addButton = screen.getAllByRole('button', { name: 'ペアを追加' }).find((el) => !inTeamPanel(el));
      await user.click(addButton as HTMLElement);
      await user.click(player('ケン'));
      await user.click(player('コマ'));
      expect(inTeamPanel(player('ケン'))).toBe(false);
      expect(player('ケン').closest('table')).not.toBeNull();
      expect(screen.queryByText(TEAM_MATCH_MESSAGES.noIndividualPairs)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: '休みを設定' }));
      await user.click(player('キシ'));
      await save(user);

      await waitFor(() =>
        expect(writes()).toEqual([
          [
            'PUT',
            '/api/matches/pairings',
            {
              date: DATE,
              matchNo: 1,
              expected: { pairs: { m1: ['p1', 'p2'], m2: ['p3', 'p4'] }, restPlayerId: null },
              deletes: [],
              updates: [],
              inserts: [{ player1Id: 'p9', player2Id: 'p10' }],
              restPlayerId: 'p7',
            },
          ],
        ]),
      );
    });
  });

  describe('結果を編集: 取っ手のドラッグ', () => {
    const tokyo = () => screen.getByText('東京 vs 大阪');
    const individuals = () => screen.getByText(/^個人戦（\d+組）$/);
    /** 東京 vs 大阪 のペアを置き換える本文（expected は画面で見ていた内容） */
    const tokyoInput = (matchIds: string[]) => ({
      team1Name: '東京',
      team2Name: '大阪',
      matchIds,
      expected: { team1Name: '東京', team2Name: '大阪', matchIds: ['m1', 'm2'] },
    });

    test('個人戦のペアを団体戦の枠に落とすと，今のペア＋落としたペアで PUT する', async () => {
      await renderEdit(MIXED);
      drag(handleOf('キシ'), tokyo());
      await waitFor(() => expect(writes()).toEqual([['PUT', '/api/team-matches/t1', tokyoInput(['m1', 'm2', 'm4'])]]));
    });

    test('団体戦のペアを個人戦に落とすと，残りのペアで PUT する', async () => {
      await renderEdit(MIXED);
      drag(handleOf('アカ'), individuals());
      await waitFor(() => expect(writes()).toEqual([['PUT', '/api/team-matches/t1', tokyoInput(['m2'])]]));
    });

    test('最後の 1 組を個人戦に落とすと団体戦を DELETE する', async () => {
      await renderEdit(MIXED);
      drag(handleOf('オカ'), individuals());
      await waitFor(() => expect(writes()).toEqual([['DELETE', '/api/team-matches/t2', undefined]]));
    });

    test.each([
      ['別の団体戦の枠', 'オカ', tokyo],
      ['元と同じ団体戦の枠', 'アカ', tokyo],
      ['元と同じ個人戦の一覧', 'キシ', individuals],
    ])('%sに落としても API を呼ばない', async (_, name, target) => {
      await renderEdit(MIXED);
      drag(handleOf(name), target());
      expect(writes()).toEqual([]);
    });

    test('未保存の変更がある間は取っ手を掴めず，落としても API を呼ばない', async () => {
      await renderEdit(MIXED);
      expect(handleOf('キシ')).toHaveAttribute('draggable', 'true');

      await userEvent.type(screen.getAllByPlaceholderText('備考')[3], 'メモ');

      for (const handle of screen.getAllByLabelText('ペアを移動する取っ手')) {
        expect(handle).toHaveAttribute('draggable', 'false');
      }
      drag(handleOf('キシ'), tokyo());
      drag(handleOf('アカ'), individuals());
      expect(writes()).toEqual([]);
    });

    test('処理中は取っ手を掴めず，続けて落としても API は 1 回だけ', async () => {
      await renderEdit(MIXED, () => new Promise(() => {}));

      const dataTransfer = createDataTransfer();
      fireEvent.dragStart(handleOf('キシ'), { dataTransfer });
      // 再描画の前に 2 回落とす（無効化の表示が間に合わない連続操作）
      act(() => {
        fireEvent.drop(tokyo(), { dataTransfer });
        fireEvent.drop(tokyo(), { dataTransfer });
      });
      expect(writes()).toHaveLength(1);

      expect(handleOf('アカ')).toHaveAttribute('draggable', 'false');
      drag(handleOf('アカ'), individuals());
      expect(writes()).toHaveLength(1);
    });

    test('団体戦が無い試合では取っ手を出さない', async () => {
      await renderEdit([M4]);
      expect(screen.queryByLabelText('ペアを移動する取っ手')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '団体戦を作る' })).toBeEnabled();
    });

    test('ドラッグのほかに，ボタンの操作も残っている', async () => {
      await renderEdit(MIXED);
      expect(screen.getAllByRole('button', { name: 'ペアを追加' })).toHaveLength(2);
      expect(screen.getAllByRole('button', { name: '団体戦から外す' })).toHaveLength(3);
      expect(screen.getAllByRole('button', { name: '左右を入れ替え' })).toHaveLength(3);
    });
  });
});
