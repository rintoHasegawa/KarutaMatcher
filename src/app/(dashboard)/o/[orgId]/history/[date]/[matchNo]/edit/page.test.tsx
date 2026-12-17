import { Suspense } from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
}));

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは呼び出し内容の検証が目的のため、
// グローバル fetch へ引数をそのまま透過する（x-org-id 付与は src/lib/api/client.test.ts で検証する）
vi.mock('@/lib/api/client', () => ({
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
 * 画面表示に必要な GET を仕込み，/api/matches/m1 への書き込みは引数どおりに応答する
 * @param write - PUT / DELETE /api/matches/m1 の応答
 */
function setupFetch(write: () => Promise<Response> = () => Promise.resolve(okRes({ success: true }))) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.startsWith('/api/matches?')) return Promise.resolve(okRes(MATCHES));
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(PLAYERS));
    if (path.startsWith('/api/match-rests')) return Promise.resolve(okRes([]));
    if (path === '/api/matches/m1' && (init?.method === 'PUT' || init?.method === 'DELETE')) return write();
    return Promise.resolve(okRes({ success: true }));
  });
  return fetchMock;
}

function writeCount(method: string) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url) === '/api/matches/m1' && (init as RequestInit | undefined)?.method === method,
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
      expect(writeCount('PUT')).toBe(1);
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
      expect(writeCount('PUT')).toBe(1);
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
