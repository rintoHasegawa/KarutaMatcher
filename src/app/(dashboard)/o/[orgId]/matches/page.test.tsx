import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';
import { localToday } from '@/utils/local-date';

const replace = vi.fn();
const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
}));

import MatchesPage from './page';

const ORG_ID = 'test-org-id';
// 仕様（Issue #196）: 今日の日付はローカル時刻（利用者のブラウザ）の日付
const TODAY = localToday();

function apiPlayer(id: string, name: string, kana: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    org_id: ORG_ID,
    name,
    name_kana: kana,
    grade_option_id: null,
    rank: 'C',
    is_guest: false,
    is_active: true,
    guest_org_name: null,
    deleted_at: null,
    grade_options: { label: '一般', sort_order: 1 },
    ...overrides,
  };
}

function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

function setupFetch(players: unknown[], nextMatchNo: number | null = 3) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string) => {
    const path = String(url);
    if (path.startsWith('/api/matches/next-match-no')) {
      return Promise.resolve(
        nextMatchNo == null ? { ok: false, json: async () => ({}) } : okRes({ matchNo: nextMatchNo }),
      );
    }
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(players));
    if (path.startsWith('/api/sort-settings')) return Promise.resolve(okRes({ sortOrder: ['name'] }));
    return Promise.resolve(okRes([]));
  });
  return fetchMock;
}

describe('MatchesPage（参加者選択）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    sessionStorage.clear();
    replace.mockClear();
    push.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  test('取得が終わるまでは読み込み中を表示する', () => {
    (fetch as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));

    renderWithAuth(<MatchesPage />);

    expect(screen.getByText('読み込み中...')).toBeInTheDocument();
  });

  // 仕様（SPEC_01 対戦決定 画面 1）: 画面上部に今日の日付と次の試合番号を表示する
  test('選手一覧を取得して表示し，今日の日付と次の試合番号を表示する', async () => {
    setupFetch([apiPlayer('p1', 'あ選手', 'アセンシュ'), apiPlayer('p2', 'い選手', 'イセンシュ')], 3);

    renderWithAuth(<MatchesPage />);

    expect(await screen.findByText('あ選手')).toBeInTheDocument();
    expect(screen.getByText('い選手')).toBeInTheDocument();
    expect(screen.getByText(TODAY)).toBeInTheDocument();
    expect(screen.getByText('第3試合')).toBeInTheDocument();
  });

  test('選手が 0 件なら登録を促すメッセージを表示する', async () => {
    setupFetch([]);

    renderWithAuth(<MatchesPage />);

    expect(
      await screen.findByText('選手が登録されていません。先に選手を登録してください。'),
    ).toBeInTheDocument();
  });

  // 仕様（SPEC_01 対戦決定 画面 1）: 2 名以上選択すると「対戦決めに進む」ボタンが有効になる
  test('2 名未満では「対戦決めに進む」が押せず，2 名選ぶと有効になる', async () => {
    const user = userEvent.setup();
    setupFetch([
      apiPlayer('p1', 'あ選手', 'アセンシュ'),
      apiPlayer('p2', 'い選手', 'イセンシュ'),
    ]);

    renderWithAuth(<MatchesPage />);
    await screen.findByText('あ選手');

    const proceed = screen.getByRole('button', { name: '対戦決めに進む' });
    expect(proceed).toBeDisabled();

    await user.click(screen.getByText('あ選手'));
    expect(proceed).toBeDisabled();
    expect(screen.getByText('2人以上選択してください')).toBeInTheDocument();

    await user.click(screen.getByText('い選手'));
    expect(proceed).toBeEnabled();

    await user.click(proceed);

    // 選択した参加者を sessionStorage 経由で対戦決定画面へ引き継ぐ
    expect(JSON.parse(sessionStorage.getItem('selectedParticipantIds') ?? '[]')).toEqual(['p1', 'p2']);
    expect(push).toHaveBeenCalledWith(`/o/${ORG_ID}/matches/decide`);
  });

  // 仕様（SPEC_02 権限）: viewer は対戦決定フローに入れない（履歴へ戻す）
  test('viewer ロールでは何も描画せず取得も行わない', async () => {
    const fetchMock = setupFetch([apiPlayer('p1', 'あ選手', 'アセンシュ')]);

    const { container } = renderWithAuth(<MatchesPage />, { session: { role: 'viewer' } });

    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/o/${ORG_ID}/history`));
    expect(container).toBeEmptyDOMElement();
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/players')),
    ).toHaveLength(0);
  });
});
