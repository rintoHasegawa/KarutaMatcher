import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { renderWithAuth } from '@/test-utils/auth';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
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
    winner_id: null as string | null,
    card_diff: null as number | null,
    note: '',
    is_locked: false,
    team_match_id: 't1',
  },
];

function setupFetch(opts: { matchesOk?: boolean; teamOk?: boolean; restsOk?: boolean; matches?: typeof MATCHES }) {
  const { matchesOk = true, teamOk = true, restsOk = true, matches = MATCHES } = opts;
  (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
    const path = String(url);
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(PLAYERS));
    if (path.startsWith('/api/matches?')) return Promise.resolve(matchesOk ? okRes(matches) : errRes());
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

/** 仕様: 条件は URL に残り，URL の条件で開く．CSV 出力は閲覧メンバーも使え，今の条件の一覧がそろっているときだけ押せる */
describe('HistoryPage: 月の絞り込みと CSV 出力', () => {
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:test');
  let downloads: string[];

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    downloads = [];
    createObjectURL.mockClear();
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
  });

  afterEach(async () => {
    // 保存の後始末（revokeObjectURL）は少し遅れて呼ばれるため，差し替えを外す前に済ませる
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
    window.history.replaceState(null, '', '/');
  });

  const csvButton = () => screen.getByRole('button', { name: 'CSV 出力' });

  function matchUrls() {
    return (fetch as ReturnType<typeof vi.fn>).mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith('/api/matches?'));
  }

  function readText(blob: Blob): Promise<string> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });
  }

  test('最初は全期間で，月の指定なし', async () => {
    setupFetch({});
    renderWithAuth(<HistoryPage />);
    await screen.findByText('2026-04-01');
    expect(screen.getByText('月の指定なし')).toBeInTheDocument();
    expect(matchUrls()).toEqual(['/api/matches?']);
  });

  test('URL の条件で開き，月を送ると URL と問い合わせが変わる．ほかのクエリは残る', async () => {
    window.history.replaceState(null, '', '/o/x/history?tab=y&date_from=2026-04-01&date_to=2026-04-30&player=アカ');
    setupFetch({});
    renderWithAuth(<HistoryPage />);
    await screen.findByText('2026-04-01');
    expect(screen.getByText('2026年4月')).toBeInTheDocument();
    expect(screen.getByLabelText('選手名')).toHaveValue('アカ');
    expect(matchUrls()).toEqual(['/api/matches?date_from=2026-04-01&date_to=2026-04-30']);

    await userEvent.click(screen.getByRole('button', { name: '次の月' }));

    await waitFor(() => expect(matchUrls()).toHaveLength(2));
    expect(matchUrls()[1]).toBe('/api/matches?date_from=2026-05-01&date_to=2026-05-31');
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
      tab: 'y',
      date_from: '2026-05-01',
      date_to: '2026-05-31',
      player: 'アカ',
    });
  });

  test('開いたまま URL の条件が外れたら，全期間の表示に戻る', async () => {
    window.history.replaceState(null, '', '/o/x/history?date_from=2026-04-01&date_to=2026-04-30');
    setupFetch({});
    const { rerender } = renderWithAuth(<HistoryPage />);
    await screen.findByText('2026年4月');

    act(() => window.history.pushState(null, '', '/o/x/history'));
    rerender(<HistoryPage />);

    await screen.findByText('月の指定なし');
    await waitFor(() => expect(matchUrls().at(-1)).toBe('/api/matches?'));
    expect(screen.getByLabelText('開始日')).toHaveValue('');
  });

  test('閲覧メンバーも，表示中の条件の一覧を CSV に出力できる', async () => {
    window.history.replaceState(null, '', '/o/x/history?date_from=2026-04-01&date_to=2026-04-30');
    setupFetch({});
    renderWithAuth(<HistoryPage />, { session: { role: 'viewer' } });
    expect(csvButton()).toBeDisabled();
    await waitFor(() => expect(csvButton()).toBeEnabled());
    expect(screen.queryByRole('button', { name: '追加' })).not.toBeInTheDocument();

    await userEvent.click(csvButton());

    expect(downloads).toEqual(['対戦履歴_2026年4月.csv']);
    const text = await readText(createObjectURL.mock.calls[0][0]);
    expect(text.replace(/^\uFEFF/, '').split('\r\n')).toEqual([
      '日付,試合番号,選手1,選手1の級,選手2,選手2の級,勝者,枚数差,団体戦,備考',
      '2026-04-01,1,アカ,C,イト,C,,,東京 vs 大阪,',
      '',
    ]);
  });

  test.each([
    ['対戦', { matchesOk: false }, '対戦データの取得に失敗しました'],
    ['休み', { restsOk: false }, '休みの取得に失敗しました'],
    ['団体戦', { teamOk: false }, TEAM_NOTICE],
  ])('%s の取得に失敗したら CSV 出力は押せない', async (_label, opts, message) => {
    setupFetch(opts);
    renderWithAuth(<HistoryPage />);
    await screen.findByText(message);
    expect(csvButton()).toBeDisabled();
  });

  // 仕様: 「結果が未記録の対戦だけ」は URL の unrecorded=1 に残り，CSV は画面と同じ対戦を出す
  describe('結果が未記録の対戦だけ', () => {
    const NOT_FOUND = 'この条件で結果が未記録の対戦はありません';
    const RECORDED = { ...MATCHES[0], id: 'm2', match_no: 2, winner_id: 'p1', card_diff: 7 };
    const checkbox = () => screen.getByRole('checkbox', { name: '結果が未記録の対戦だけ' });
    const query = () => Object.fromEntries(new URLSearchParams(window.location.search));

    test('押すとすぐに一覧と URL に反映し，月を送っても残り，リセットで外れる', async () => {
      window.history.replaceState(null, '', '/o/x/history?date_from=2026-04-01&date_to=2026-04-30');
      setupFetch({ matches: [...MATCHES, RECORDED] });
      renderWithAuth(<HistoryPage />);
      await screen.findByText('第2試合');

      await userEvent.click(checkbox());
      await waitFor(() => expect(screen.queryByText('第2試合')).not.toBeInTheDocument());
      await screen.findByText('第1試合');
      expect(query()).toEqual({ date_from: '2026-04-01', date_to: '2026-04-30', unrecorded: '1' });

      await userEvent.click(screen.getByRole('button', { name: '次の月' }));
      expect(query()).toEqual({ date_from: '2026-05-01', date_to: '2026-05-31', unrecorded: '1' });
      expect(checkbox()).toBeChecked();

      await userEvent.click(screen.getByRole('button', { name: 'リセット' }));
      expect(query()).toEqual({});
      expect(checkbox()).not.toBeChecked();
      await screen.findByText('第2試合');
    });

    test('URL の unrecorded=1 で開くと付いた状態で，CSV は画面と同じ対戦だけを出す．ファイル名に条件は入れない', async () => {
      window.history.replaceState(null, '', '/o/x/history?date_from=2026-04-01&date_to=2026-04-30&unrecorded=1');
      setupFetch({ matches: [...MATCHES, RECORDED] });
      renderWithAuth(<HistoryPage />);
      await waitFor(() => expect(csvButton()).toBeEnabled());
      expect(checkbox()).toBeChecked();
      expect(screen.queryByText('第2試合')).not.toBeInTheDocument();

      await userEvent.click(csvButton());

      expect(downloads).toEqual(['対戦履歴_2026年4月.csv']);
      const text = await readText(createObjectURL.mock.calls[0][0]);
      expect(text.split('\r\n').slice(1)).toEqual(['2026-04-01,1,アカ,C,イト,C,,,東京 vs 大阪,', '']);
    });

    test('開いたまま URL の条件が外れたら（ヘッダーの「対戦履歴」），チェックも一覧も戻る', async () => {
      window.history.replaceState(null, '', '/o/x/history?unrecorded=1');
      setupFetch({ matches: [...MATCHES, RECORDED] });
      const { rerender } = renderWithAuth(<HistoryPage />);
      await screen.findByText('第1試合');

      act(() => window.history.pushState(null, '', '/o/x/history'));
      rerender(<HistoryPage />);

      await screen.findByText('第2試合');
      expect(checkbox()).not.toBeChecked();
    });

    test('該当が無いときは専用の文を出し，CSV 出力は押せない', async () => {
      window.history.replaceState(null, '', '/o/x/history?unrecorded=1');
      setupFetch({ matches: [RECORDED] });
      renderWithAuth(<HistoryPage />);
      await screen.findByText(NOT_FOUND);
      expect(csvButton()).toBeDisabled();
    });

    test('最初の取得に失敗したら，「無い」と言わない', async () => {
      window.history.replaceState(null, '', '/o/x/history?unrecorded=1');
      setupFetch({ matchesOk: false });
      renderWithAuth(<HistoryPage />);
      await screen.findByText('対戦データの取得に失敗しました');
      expect(screen.queryByText(/ありません/)).not.toBeInTheDocument();
    });

    test('該当が無い一覧から月を変えた取得に失敗したら，新しい月に「無い」と言わない', async () => {
      window.history.replaceState(null, '', '/o/x/history?date_from=2026-04-01&date_to=2026-04-30&unrecorded=1');
      setupFetch({ matches: [RECORDED] });
      renderWithAuth(<HistoryPage />);
      await screen.findByText(NOT_FOUND);

      setupFetch({ matchesOk: false });
      await userEvent.click(screen.getByRole('button', { name: '次の月' }));

      await screen.findByText('対戦データの取得に失敗しました');
      expect(screen.queryByText(/ありません/)).not.toBeInTheDocument();
    });
  });
});
