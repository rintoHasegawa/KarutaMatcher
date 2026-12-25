import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';
import { createPlayerStatistics } from '@/test-utils/fixtures/statistics';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここではグローバル fetch へ透過させる
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

// ブラウザの保存だけを差し替える（CSV の中身は実物で組み立てる）
const downloadCsv = vi.hoisted(() => vi.fn<(fileName: string, csv: string) => void>());
vi.mock('@/utils/download-csv', () => ({ downloadCsv }));

import StatisticsPage from './page';

const PATH = '/o/x/statistics';
const STATS = [
  createPlayerStatistics({
    playerId: 'a', playerName: 'アカ', playerNameKana: 'あか', rank: 'B', matchesPlayed: 4, wins: 1, losses: 3, winRate: 25,
    attendanceDays: 2, rests: 1,
    monthlyStats: [{ month: '2026-12', matchesPlayed: 4, wins: 1, losses: 3, winRate: 25, attendanceDays: 2, rests: 1 }],
  }),
  createPlayerStatistics({
    playerId: 'i', playerName: 'イト', playerNameKana: 'いと', rank: 'A', matchesPlayed: 2, wins: 2, winRate: 100,
    attendanceDays: 1, rests: 0,
    monthlyStats: [{ month: '2026-12', matchesPlayed: 2, wins: 2, losses: 0, winRate: 100, attendanceDays: 1, rests: 0 }],
  }),
];

const okRes = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response;
const errRes = () => ({ ok: false, status: 500, json: async () => ({ error: 'fail' }) }) as Response;

/** 統計の応答（テストの中で差し替える） */
let respond: () => Response | Promise<Response>;
let sortOrder: string[];

function open(search = '', role: 'viewer' | 'editor' = 'editor') {
  window.history.replaceState(null, '', `${PATH}${search}`);
  return renderWithAuth(<StatisticsPage />, { session: { role } });
}

function statisticsQueries() {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls
    .map(([url]) => new URL(String(url), 'http://localhost'))
    .filter((url) => url.pathname === '/api/statistics')
    .map((url) => Object.fromEntries(url.searchParams));
}

const urlQuery = () => Object.fromEntries(new URLSearchParams(window.location.search));
const csvButton = () => screen.getByRole('button', { name: 'CSV 出力' });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const statusSelect = () => screen.getByDisplayValue(/アクティブ|すべて/);
const shownNames = () =>
  screen.getAllByRole('button', { name: /^(アカ|イト)$/ }).map((button) => button.textContent?.slice(0, 2));

describe('StatisticsPage', () => {
  beforeEach(() => {
    respond = () => okRes(STATS);
    sortOrder = ['name', 'rank', 'grade'];
    downloadCsv.mockClear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url.startsWith('/api/statistics') ? respond() : okRes({ sortOrder }))),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  test('最初は全期間・アクティブで，URL には何も書かない', async () => {
    open();
    await screen.findByRole('table');
    expect(screen.getByText('月の指定なし')).toBeInTheDocument();
    expect(statusSelect()).toHaveDisplayValue('アクティブ');
    expect(statisticsQueries()).toEqual([{ active: 'active' }]);
    expect(window.location.search).toBe('');
  });

  test('URL の条件で開き，月・状態を変えると URL と問い合わせが変わる', async () => {
    open('?tab=y&date_from=2026-12-01&date_to=2026-12-31&active=all');
    await screen.findByRole('table');
    expect(screen.getByText('2026年12月')).toBeInTheDocument();
    expect(statusSelect()).toHaveDisplayValue('すべて');
    expect(statisticsQueries()).toEqual([{ date_from: '2026-12-01', date_to: '2026-12-31', active: 'all' }]);

    await press('次の月');
    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));
    expect(statisticsQueries()[1]).toEqual({ date_from: '2027-01-01', date_to: '2027-01-31', active: 'all' });
    expect(urlQuery()).toEqual({ tab: 'y', date_from: '2027-01-01', date_to: '2027-01-31', active: 'all' });

    await userEvent.selectOptions(statusSelect(), 'アクティブ');
    await waitFor(() => expect(statisticsQueries()).toHaveLength(3));
    expect(statisticsQueries()[2]).toEqual({ date_from: '2027-01-01', date_to: '2027-01-31', active: 'active' });
    expect(urlQuery()).toEqual({ tab: 'y', date_from: '2027-01-01', date_to: '2027-01-31' });

    await press('全期間');
    await waitFor(() => expect(statisticsQueries()).toHaveLength(4));
    expect(statisticsQueries()[3]).toEqual({ active: 'active' });
    expect(urlQuery()).toEqual({ tab: 'y' });
  });

  test('URL の不正な値は既定に戻して問い合わせる', async () => {
    open('?date_from=2026-02-30&date_to=abc&active=xyz');
    await screen.findByRole('table');
    expect(statisticsQueries()).toEqual([{ active: 'active' }]);
    expect(statusSelect()).toHaveDisplayValue('アクティブ');
  });

  test('開いたまま URL の条件が外れたら，既定の表示に戻る', async () => {
    const { rerender } = open('?date_from=2026-12-01&date_to=2026-12-31&active=all');
    await screen.findByRole('table');
    act(() => window.history.pushState(null, '', PATH));
    rerender(<StatisticsPage />);
    await screen.findByText('月の指定なし');
    await waitFor(() => expect(statisticsQueries().at(-1)).toEqual({ active: 'active' }));
    expect(statusSelect()).toHaveDisplayValue('アクティブ');
  });

  test('設定のソート順で並べる', async () => {
    sortOrder = ['rank', 'name', 'grade'];
    open();
    await screen.findByRole('table');
    await waitFor(() => expect(shownNames()).toEqual(['イト', 'アカ']));
  });

  test('月を変えて読み込んでいる間も並び順と開いた詳細を保ち，その間 CSV は押せない', async () => {
    open('?date_from=2026-12-01&date_to=2026-12-31');
    await screen.findByRole('table');
    await press('勝率');
    await press('アカ');
    expect(shownNames()).toEqual(['イト', 'アカ']);

    let release!: (res: Response) => void;
    respond = () => new Promise<Response>((resolve) => (release = resolve));
    await press('前の月');
    expect(await screen.findByText('読み込み中...')).toBeInTheDocument();
    expect(csvButton()).toBeDisabled();

    await act(async () => release(okRes(STATS)));
    // 開いた詳細の中にも表があるので，見出しで待つ
    await screen.findByRole('columnheader', { name: '選手名' });
    expect(shownNames()).toEqual(['イト', 'アカ']);
    expect(screen.getAllByRole('columnheader', { name: '勝率' })[0]).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getByRole('button', { name: 'アカ' })).toHaveAttribute('aria-expanded', 'true');
    const monthly = screen.getByRole('heading', { name: '月別' }).parentElement!;
    expect(within(monthly).getByText('2026年12月')).toBeInTheDocument();
    expect(csvButton()).toBeEnabled();
  });

  test('閲覧メンバーも，画面の並び順のまま CSV に出力できる', async () => {
    open('?date_from=2026-12-01&date_to=2026-12-31', 'viewer');
    await waitFor(() => expect(csvButton()).toBeEnabled());
    await press('勝率');
    await press('CSV 出力');
    expect(downloadCsv.mock.calls).toEqual([
      [
        '統計_2026年12月.csv',
        '\uFEFF選手名,級,区分,対戦数,勝,負,未記録,勝率(%),参加日数,休み\r\nイト,A,,2,2,0,0,100,1,0\r\nアカ,B,,4,1,3,0,25,2,1\r\n',
      ],
    ]);
  });

  test('0 件なら CSV は押せない', async () => {
    respond = () => okRes([]);
    open();
    await screen.findByText('統計データがありません');
    expect(csvButton()).toBeDisabled();
  });

  test('条件を変えた取得が失敗したらエラーを出し，前の条件の表が残っていても CSV は押せない', async () => {
    open();
    await waitFor(() => expect(csvButton()).toBeEnabled());
    respond = errRes;
    await press('前の月');
    await screen.findByText('統計データの取得に失敗しました');
    expect(csvButton()).toBeDisabled();

    respond = () => okRes(STATS);
    await press('全期間');
    await waitFor(() => expect(csvButton()).toBeEnabled());
    expect(screen.queryByText('統計データの取得に失敗しました')).not.toBeInTheDocument();
  });

  describe('対戦表', () => {
    const versus = (opponentId: string, wins: number, losses: number) => ({
      opponentId, opponentName: opponentId, opponentDeleted: false, matches: wins + losses, wins, losses,
    });
    const crossTable = () => screen.findByRole('region', { name: '対戦表' });

    beforeEach(() => {
      respond = () =>
        okRes([{ ...STATS[0], headToHead: [versus('i', 1, 2)] }, { ...STATS[1], headToHead: [versus('a', 2, 1)] }]);
    });

    test('表示を変えてもほかの条件は消えず，条件を変えても表示は消えない．表示の切り替えでは取り直さない', async () => {
      open('?date_from=2026-12-01&date_to=2026-12-31&active=all');
      await screen.findByRole('table');
      await press('対戦表');
      await crossTable();
      const december = { date_from: '2026-12-01', date_to: '2026-12-31', active: 'all' };
      expect(urlQuery()).toEqual({ ...december, view: 'cross' });
      expect(statisticsQueries()).toEqual([december]);

      await press('次の月');
      await waitFor(() => expect(statisticsQueries()).toHaveLength(2));
      await userEvent.selectOptions(statusSelect(), 'アクティブ');
      await waitFor(() => expect(statisticsQueries()).toHaveLength(3));
      expect(statisticsQueries()[2]).toEqual({ date_from: '2027-01-01', date_to: '2027-01-31', active: 'active' });
      expect(urlQuery()).toEqual({ date_from: '2027-01-01', date_to: '2027-01-31', view: 'cross' });
      await crossTable();

      await press('成績');
      await screen.findByRole('columnheader', { name: '勝率' });
      expect(urlQuery()).toEqual({ date_from: '2027-01-01', date_to: '2027-01-31' });
    });

    test('URL の view=cross で対戦表を開き，不正な値は成績を開く', async () => {
      const { unmount } = open('?view=cross');
      await crossTable();
      unmount();
      open('?view=xyz');
      await screen.findByRole('columnheader', { name: '勝率' });
      expect(screen.queryByRole('region', { name: '対戦表' })).not.toBeInTheDocument();
    });

    test('成績で選んだ並び順のまま，対戦表と CSV を出す', async () => {
      open('?date_from=2026-12-01&date_to=2026-12-31');
      await screen.findByRole('table');
      await press('勝率');
      await press('対戦表');
      await crossTable();
      expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['イト', 'アカ']);
      await press('CSV 出力');
      expect(downloadCsv.mock.calls).toEqual([
        ['対戦表_2026年12月.csv', '\uFEFF選手名,イト,アカ\r\nイト,―,2勝1敗\r\nアカ,1勝2敗,―\r\n'],
      ]);
    });

    test('休みだけの選手しかいなければ，成績では CSV を押せ，対戦表では「統計データがありません」で押せない', async () => {
      respond = () => okRes([createPlayerStatistics({ playerId: 'r', playerName: 'ヤス', attendanceDays: 1, rests: 1 })]);
      open();
      await screen.findByRole('button', { name: 'ヤス' });
      await waitFor(() => expect(csvButton()).toBeEnabled());

      await press('対戦表');
      await screen.findByText('統計データがありません');
      expect(csvButton()).toBeDisabled();

      await press('成績');
      await screen.findByRole('button', { name: 'ヤス' });
      expect(csvButton()).toBeEnabled();
    });

    test('0 件・取得の失敗のときは CSV を押せない', async () => {
      respond = () => okRes([]);
      open('?view=cross');
      await screen.findByText('統計データがありません');
      expect(csvButton()).toBeDisabled();
      respond = errRes;
      await press('前の月');
      await screen.findByText('統計データの取得に失敗しました');
      expect(csvButton()).toBeDisabled();
    });
  });
});
