import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここではグローバル fetch へ透過させる
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

import HistoryPage from './page';

const TEAM_NOTICE = /団体戦の取得に失敗しました/;

function okRes(data: unknown) {
  return { ok: true, status: 200, json: async () => data } as Response;
}

function errRes(status = 500) {
  return { ok: false, status, json: async () => ({ error: 'fail' }) } as Response;
}

const PLAYERS = [
  { id: 'p1', name: 'アカ', name_kana: 'あか', rank: 'C', deleted_at: null },
  { id: 'p2', name: 'イト', name_kana: 'いと', rank: 'C', deleted_at: null },
];

const MATCHES = [
  {
    id: 'm1',
    date: '2026-04-01',
    match_no: 1,
    player1_id: 'p1',
    player2_id: 'p2',
    player1_rank: 'C',
    player2_rank: 'C',
    winner_id: null,
    card_diff: null,
    note: '',
    is_locked: false,
    team_match_id: 't1',
  },
];

function setupFetch(opts: { matchesOk?: boolean; teamOk?: boolean; restsOk?: boolean }) {
  const { matchesOk = true, teamOk = true, restsOk = true } = opts;
  (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
    const path = String(url);
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(PLAYERS));
    if (path.startsWith('/api/matches?')) return Promise.resolve(matchesOk ? okRes(MATCHES) : errRes());
    if (path.startsWith('/api/match-rests')) return Promise.resolve(restsOk ? okRes([]) : errRes());
    if (path.startsWith('/api/team-matches')) {
      return Promise.resolve(
        teamOk
          ? okRes([{ id: 't1', date: '2026-04-01', team1_name: '東京', team2_name: '大阪', created_at: '' }])
          : errRes(),
      );
    }
    return Promise.resolve(okRes({}));
  });
}

// 仕様（Issue #207 団体戦）: 団体戦の取得に失敗したら琥珀色の 1 行「団体戦の取得に失敗しました…」を出す．
// 対戦データ自体の取得が失敗しているときは出さない
describe('HistoryPage: 団体戦の取得失敗の注意', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test('団体戦の取得に失敗したら琥珀色の注意を 1 行出し，対戦は表示する', async () => {
    setupFetch({ teamOk: false });
    renderWithAuth(<HistoryPage />);

    const notice = await screen.findByText(TEAM_NOTICE);
    expect(notice.className).toMatch(/amber/);
    expect(screen.getAllByText(TEAM_NOTICE)).toHaveLength(1);
    await screen.findByText('2026-04-01');
    expect(screen.queryByText('対戦データの取得に失敗しました')).not.toBeInTheDocument();
  });

  test('団体戦の取得に成功したら注意は出さない', async () => {
    setupFetch({});
    renderWithAuth(<HistoryPage />);

    await screen.findByText('2026-04-01');
    expect(screen.queryByText(TEAM_NOTICE)).not.toBeInTheDocument();
  });

  test('対戦データ自体の取得が失敗しているときは団体戦の注意を出さない', async () => {
    setupFetch({ matchesOk: false, teamOk: false });
    renderWithAuth(<HistoryPage />);

    await screen.findByText('対戦データの取得に失敗しました');
    expect(screen.queryByText(TEAM_NOTICE)).not.toBeInTheDocument();
  });

  test('休みの取得にも失敗したら，両方の失敗を知らせて対戦は表示する', async () => {
    setupFetch({ teamOk: false, restsOk: false });
    renderWithAuth(<HistoryPage />);

    await screen.findByText('2026-04-01');
    expect(screen.getByText('休みの取得に失敗しました')).toBeInTheDocument();
    expect(screen.getByText(TEAM_NOTICE)).toBeInTheDocument();
  });
});
