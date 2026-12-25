import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { REALTIME_REFRESH_DEBOUNCE_MS } from '@/constants/realtime';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { emitDbChange } from '@/test-utils/realtime';

import { useMatchHistoryPage } from './use-match-history-page';

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは呼び出し内容の検証が
// 目的のため、グローバル fetch へ透過するモックにする。
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));
vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);
const invalidateLastChanges = vi.fn();
vi.mock('@/hooks/use-last-change', () => ({ invalidateLastChanges: (t: string) => invalidateLastChanges(t) }));

type PlayerRow = {
  id: string;
  name: string;
  name_kana: string;
  rank: string;
  deleted_at: string | null;
};

function player(id: string, name: string, deletedAt: string | null = null): PlayerRow {
  return { id, name, name_kana: name, rank: 'C', deleted_at: deletedAt };
}

function matchRow(overrides: Record<string, unknown>) {
  return {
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
    ...overrides,
  };
}

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function setupFetch(opts: {
  players: PlayerRow[];
  matches: ReturnType<typeof matchRow>[];
  rests: { player_id: string; date: string; match_no: number }[];
}) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string) => {
    const path = String(url);
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(opts.players));
    if (path.startsWith('/api/matches?')) return Promise.resolve(okRes(opts.matches));
    if (path.startsWith('/api/match-rests')) return Promise.resolve(okRes(opts.rests));
    return Promise.resolve(okRes({}));
  });
  return fetchMock;
}

const DELETED_AT = '2026-03-01T00:00:00Z';

// 仕様（SPEC_01「対戦履歴閲覧」/ Issue #173）:
// 対戦履歴の一覧は削除済みを含めた選手一覧（include_deleted=1）で選手名を解決する
describe('useMatchHistoryPage: 削除済みの選手（Issue #173）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function renderLoaded(opts: Parameters<typeof setupFetch>[0]) {
    const fetchMock = setupFetch(opts);
    const view = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    return { ...view, fetchMock };
  }

  test('選手一覧は include_deleted=1 を付けて取得する', async () => {
    const { fetchMock } = await renderLoaded({
      players: [player('p1', 'アカ'), player('p2', 'イト')],
      matches: [matchRow({})],
      rests: [],
    });

    const playerUrls = fetchMock.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith('/api/players'));
    expect(playerUrls).toHaveLength(1);
    const params = new URL(playerUrls[0], 'http://localhost').searchParams;
    expect(params.get('include_deleted')).toBe('1');
  });

  test('ペアの削除済みの選手の名前を解決し，deleted_at を保持する', async () => {
    const { result } = await renderLoaded({
      players: [player('p1', 'アカ'), player('pd', 'ケシ', DELETED_AT)],
      matches: [matchRow({ player2_id: 'pd' })],
      rests: [],
    });

    const m = result.current.matches[0];
    expect(m.player2?.name).toBe('ケシ');
    expect(m.player2?.deleted_at).toBe(DELETED_AT);
    expect(m.player1?.deleted_at).toBeNull();
  });

  test('休みの削除済みの選手は名前と削除済みの印，選手 ID を持つ', async () => {
    const { result } = await renderLoaded({
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('pd', 'ケシ', DELETED_AT)],
      matches: [matchRow({})],
      rests: [{ player_id: 'pd', date: '2026-04-01', match_no: 1 }],
    });

    expect(result.current.restPlayerMap.get('2026-04-01:1')).toEqual({
      playerId: 'pd',
      name: 'ケシ',
      deleted: true,
    });
  });

  test('選手名の絞り込みで削除済みの選手の対戦も見つかる', async () => {
    const fetchMock = setupFetch({
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('pd', 'ケシ', DELETED_AT)],
      matches: [matchRow({ id: 'm1' }), matchRow({ id: 'm2', player1_id: 'pd' })],
      rests: [],
    });
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setFilter({ dateFrom: '', dateTo: '', playerName: 'ケシ' }));
    await waitFor(() => expect(result.current.matches.map((m) => m.id)).toEqual(['m2']));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/players')).length).toBeGreaterThanOrEqual(2);
  });
});

// 仕様（Issue #207 団体戦）: /api/team-matches が失敗（HTTP エラー・通信エラー・JSON が読めない）しても
// error は null のまま，teamMatchError に注意文を入れ，全ペアを個人戦として表示し，console.error で記録する．
// フィルタを変えて取り直したら teamMatchError は消える
describe('useMatchHistoryPage: 団体戦の取得', () => {
  const TEAM = { id: 't1', date: '2026-04-01', team1_name: '東京', team2_name: '大阪', created_at: '2026-04-01T00:00:00Z' };
  const players = [player('p1', 'アカ'), player('p2', 'イト')];
  const matches = [matchRow({ id: 'm1', team_match_id: 't1' })];

  type TeamBehavior = 'ok' | 'http-error' | 'network-error' | 'bad-json';

  function setupWithTeam(behavior: () => TeamBehavior) {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => {
      const path = String(url);
      if (path.startsWith('/api/players')) return Promise.resolve(okRes(players));
      if (path.startsWith('/api/matches?')) return Promise.resolve(okRes(matches));
      if (path.startsWith('/api/match-rests')) return Promise.resolve(okRes([]));
      if (path.startsWith('/api/team-matches')) {
        switch (behavior()) {
          case 'ok':
            return Promise.resolve(okRes([TEAM]));
          case 'http-error':
            return Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'fail' }) } as Response);
          case 'network-error':
            return Promise.reject(new TypeError('Failed to fetch'));
          case 'bad-json':
            return Promise.resolve({
              ok: true,
              json: async () => {
                throw new SyntaxError('Unexpected token');
              },
            } as unknown as Response);
        }
      }
      return Promise.resolve(okRes({}));
    });
    return fetchMock;
  }

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('取得に成功したら teamMatchMap に団体戦が入り，teamMatchError は null', async () => {
    setupWithTeam(() => 'ok');
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBeNull();
    expect(result.current.teamMatchError).toBeNull();
    expect(result.current.teamMatchMap.get('t1')).toEqual(TEAM);
  });

  test.each<[string, TeamBehavior]>([
    ['HTTP エラー', 'http-error'],
    ['通信エラー', 'network-error'],
    ['JSON が読めない', 'bad-json'],
  ])('%s でも error は null のまま，注意文を入れて全ペアを個人戦として表示する', async (_label, behavior) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    setupWithTeam(() => behavior);
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBeNull();
    expect(result.current.teamMatchError).toMatch(/^団体戦の取得に失敗しました/);
    expect(result.current.teamMatchMap.size).toBe(0);
    expect(result.current.matches.map((m) => m.id)).toEqual(['m1']);
    expect(consoleError).toHaveBeenCalled();
  });

  test('フィルタを変えて取り直し，団体戦の取得に成功したら teamMatchError は消える', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let behavior: TeamBehavior = 'http-error';
    setupWithTeam(() => behavior);
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.teamMatchError).not.toBeNull();

    behavior = 'ok';
    act(() => result.current.setFilter({ dateFrom: '2026-04-01', dateTo: '', playerName: '' }));

    await waitFor(() => expect(result.current.teamMatchMap.get('t1')).toEqual(TEAM));
    expect(result.current.teamMatchError).toBeNull();
    expect(result.current.error).toBeNull();
  });

  test('団体戦の取得は対戦と同じ日付の条件で問い合わせる', async () => {
    const fetchMock = setupWithTeam(() => 'ok');
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setFilter({ dateFrom: '2026-04-01', dateTo: '2026-04-30', playerName: '' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/team-matches?') && String(url).includes('date_from=2026-04-01')),
      ).toBe(true),
    );
    const last = fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => u.startsWith('/api/team-matches')).at(-1)!;
    const params = new URL(last, 'http://localhost').searchParams;
    expect(params.get('date_from')).toBe('2026-04-01');
    expect(params.get('date_to')).toBe('2026-04-30');
  });
});

describe('useMatchHistoryPage: 他の人の変更の反映（リアルタイム）', () => {
  function matchQueries() {
    return (fetch as ReturnType<typeof vi.fn>).mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith('/api/matches?'));
  }

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    invalidateLastChanges.mockClear();
    setupFetch({
      players: [player('p1', '山田'), player('p2', '佐藤')],
      matches: [matchRow({})],
      rests: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each([['matches'], ['match_rests'], ['team_matches'], ['players']] as const)(
    '%s が変わると今の絞り込みのまま取り直す',
    async (table) => {
      const { result } = renderHook(() => useMatchHistoryPage());
      await waitFor(() => expect(result.current.loading).toBe(false));
      act(() => result.current.setFilter({ dateFrom: '2026-04-01', dateTo: '2026-04-30', playerName: '' }));
      await waitFor(() => expect(matchQueries()).toHaveLength(2));

      emitDbChange(table);
      await waitFor(() => expect(matchQueries()).toHaveLength(3));
      expect(matchQueries()[2]).toBe(matchQueries()[1]);
      expect(matchQueries()[2]).toContain('date_from=2026-04-01');
    },
  );

  test('取り直しの間も「読み込み中」に切り替えず，今の一覧を出したまま差し替える', async () => {
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.matches.map((m) => m.id)).toEqual(['m1']);

    const base = (fetch as ReturnType<typeof vi.fn>).getMockImplementation() as (url: string) => Promise<Response>;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    (fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      await gate;
      if (String(url).startsWith('/api/matches?')) return okRes([matchRow({ id: 'm2' })]);
      return base(url);
    });

    emitDbChange('matches');
    await waitFor(() => expect((fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(4));
    expect(result.current.loading).toBe(false);
    expect(result.current.matches.map((m) => m.id)).toEqual(['m1']);

    await act(async () => release());
    await waitFor(() => expect(result.current.matches.map((m) => m.id)).toEqual(['m2']));
    expect(result.current.loading).toBe(false);
  });

  test('対戦の最終変更（だれが・いつ）のキャッシュも捨てる', async () => {
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    emitDbChange('match_rests');
    await waitFor(() => expect(invalidateLastChanges).toHaveBeenCalledWith('matches'));
  });

  test('対戦履歴に関係しないテーブル（区分・メンバー・会の設定）の変更では取り直さない', async () => {
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));

    emitDbChange('grade_options');
    emitDbChange('memberships');
    emitDbChange('organizations');
    await new Promise((r) => setTimeout(r, REALTIME_REFRESH_DEBOUNCE_MS + 100));
    expect(matchQueries()).toHaveLength(1);
  });

  test('参加・再接続（null）では取り直す', async () => {
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    emitDbChange(null);
    await waitFor(() => expect(matchQueries()).toHaveLength(2));
  });

  test('refresh() でも読み込み中を出さずに取り直す', async () => {
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.refresh());
    expect(result.current.loading).toBe(false);
    await waitFor(() => expect(matchQueries()).toHaveLength(2));
  });
});

// 仕様: 休みが読めないまま反映すると，表示中の休みが消え参加人数が 1 人少なく見える．
// 静かな取り直しでは今の表示を残し（試合の編集画面と同じ），残す表示が無いときは対戦だけを出して，どちらも error で知らせる
describe('useMatchHistoryPage: 休みの取得', () => {
  const REST = { player_id: 'p3', date: '2026-04-01', match_no: 1 };
  const REST_KEY = '2026-04-01:1';
  const REST_ERROR = '休みの取得に失敗しました';
  const errRes = { ok: false, status: 500, json: async () => ({ error: 'fail' }) } as Response;

  /** 応答を差し替えながら使う．matchId は一覧が差し替わったかを見分けるための対戦の ID */
  const server = { matchId: 'm1', rests: () => Promise.resolve(okRes([REST])) };

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.matchId = 'm1';
    server.rests = () => Promise.resolve(okRes([REST]));
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      const path = String(url);
      if (path.startsWith('/api/players')) {
        return Promise.resolve(okRes([player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウメ')]));
      }
      if (path.startsWith('/api/matches?')) return Promise.resolve(okRes([matchRow({ id: server.matchId })]));
      if (path.startsWith('/api/match-rests')) return server.rests();
      return Promise.resolve(okRes([]));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('静かな取り直しで休みだけ失敗したら，表示中の休みと対戦を残して error で知らせる', async () => {
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.restPlayerMap.get(REST_KEY)?.name).toBe('ウメ'));

    server.matchId = 'm2';
    server.rests = () => Promise.resolve(errRes);
    act(() => result.current.refresh());

    await waitFor(() => expect(result.current.error).toBe(REST_ERROR));
    expect(result.current.restPlayerMap.get(REST_KEY)?.name).toBe('ウメ');
    expect(result.current.matches.map((m) => m.id)).toEqual(['m1']);
    expect(result.current.loading).toBe(false);

    // 次の取り直しで取得できたら，新しい内容にしてエラーを消す
    server.rests = () => Promise.resolve(okRes([]));
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.matches.map((m) => m.id)).toEqual(['m2']));
    expect(result.current.error).toBeNull();
    expect(result.current.restPlayerMap.size).toBe(0);
  });

  test('最初の取得で休みだけ失敗したら，対戦は表示して error で知らせる', async () => {
    server.rests = () => Promise.resolve(errRes);
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe(REST_ERROR);
    expect(result.current.matches.map((m) => m.id)).toEqual(['m1']);
    expect(result.current.restPlayerMap.size).toBe(0);
  });

  test('最初の取得を静かな取り直しが追い越し，休みだけ失敗しても対戦は表示する', async () => {
    server.rests = () => Promise.resolve(errRes);
    const { result } = renderHook(() => useMatchHistoryPage());
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe(REST_ERROR);
    expect(result.current.matches.map((m) => m.id)).toEqual(['m1']);
  });

  test('条件を変えた取得を静かな取り直しが追い越し，休みだけ失敗したら，前の条件の一覧を残さない', async () => {
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.restPlayerMap.size).toBe(1));

    server.matchId = 'm2';
    server.rests = () => Promise.resolve(errRes);
    act(() => result.current.setFilter({ dateFrom: '2026-05-01', dateTo: '', playerName: '' }));
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.error).toBe(REST_ERROR));

    expect(result.current.matches.map((m) => m.id)).toEqual(['m2']);
    expect(result.current.restPlayerMap.size).toBe(0);
  });

  // 残している一覧は団体戦のペアも個人戦として出したままなので，その注意も残す
  test.each([
    ['静かな取り直し', (page: ReturnType<typeof useMatchHistoryPage>) => page.refresh()],
    [
      '条件の変更',
      (page: ReturnType<typeof useMatchHistoryPage>) =>
        page.setFilter({ dateFrom: '2026-04-01', dateTo: '', playerName: '' }),
    ],
  ])('団体戦の取得失敗の注意が出ているとき，%sに失敗して前の一覧を残すなら注意も残す', async (_label, reload) => {
    const base = (fetch as ReturnType<typeof vi.fn>).getMockImplementation() as (url: string) => Promise<Response>;
    let playersFail = false;
    let teamsFail = true;
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      const path = String(url);
      if (path.startsWith('/api/team-matches') && teamsFail) return Promise.resolve(errRes);
      if (path.startsWith('/api/players') && playersFail) return Promise.resolve(errRes);
      return base(url);
    });
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.teamMatchError).toBe(TEAM_MATCH_MESSAGES.fetchFailed);

    playersFail = true;
    act(() => reload(result.current));
    await waitFor(() => expect(result.current.error).toBe('選手データの取得に失敗しました'));
    expect(result.current.loading).toBe(false);
    expect(result.current.matches.map((m) => m.id)).toEqual(['m1']);
    expect(result.current.teamMatchError).toBe(TEAM_MATCH_MESSAGES.fetchFailed);

    // 団体戦も含めて取得できたら消える
    playersFail = false;
    teamsFail = false;
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.teamMatchError).toBeNull());
    expect(result.current.error).toBeNull();
  });

  test('団体戦の取得失敗の注意は，静かな取り直しで休みだけ失敗しても残す', async () => {
    const base = (fetch as ReturnType<typeof vi.fn>).getMockImplementation() as (url: string) => Promise<Response>;
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) =>
      String(url).startsWith('/api/team-matches') ? Promise.resolve(errRes) : base(url),
    );
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.teamMatchError).toBe(TEAM_MATCH_MESSAGES.fetchFailed));

    server.rests = () => Promise.resolve(errRes);
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.error).toBe(REST_ERROR));
    expect(result.current.teamMatchError).toBe(TEAM_MATCH_MESSAGES.fetchFailed);
  });

  test('休みの本文を読む間に条件が変わったら，古い条件の一覧で上書きしない', async () => {
    let releaseOld!: () => void;
    const readOld = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseOld = () => resolve([REST]);
        }),
    );
    server.rests = () => Promise.resolve({ ok: true, json: readOld } as unknown as Response);
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(readOld).toHaveBeenCalled());

    server.matchId = 'm2';
    server.rests = () => Promise.resolve(okRes([]));
    act(() => result.current.setFilter({ dateFrom: '2026-05-01', dateTo: '', playerName: '' }));
    await waitFor(() => expect(result.current.matches.map((m) => m.id)).toEqual(['m2']));

    await act(async () => releaseOld());
    expect(result.current.matches.map((m) => m.id)).toEqual(['m2']);
    expect(result.current.restPlayerMap.size).toBe(0);
  });
});

describe('useMatchHistoryPage: 試合の保護（toggleLock）の失敗', () => {
  let lockResponse: () => Promise<Response>;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    const fetchMock = setupFetch({
      players: [player('p1', 'アカ'), player('p2', 'イト')],
      matches: [matchRow({})],
      rests: [],
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = fetchMock.getMockImplementation() as (url: string) => Promise<Response>;
    fetchMock.mockImplementation((url: string) => (url === '/api/matches/lock' ? lockResponse() : base(url)));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each<[string, () => Promise<Response>, string]>([
    [
      'API のエラー',
      () => Promise.resolve({ ok: false, status: 403, json: async () => ({ error: '権限がありません' }) } as Response),
      '権限がありません',
    ],
    [
      'JSON でない失敗応答',
      () =>
        Promise.resolve({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError('Unexpected token');
          },
        } as unknown as Response),
      'ロック切替に失敗しました',
    ],
    ['通信エラー', () => Promise.reject(new TypeError('Failed to fetch')), 'ロック切替に失敗しました'],
  ])('%s では例外を投げず error で知らせ，一覧はそのまま残す．次に成功したら消える', async (_label, response, message) => {
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.loading).toBe(false));

    lockResponse = response;
    await act(async () => {
      await expect(result.current.toggleLock('2026-04-01', 1, true)).resolves.toBeUndefined();
    });
    expect(result.current.error).toBe(message);
    expect(result.current.matches.map((m) => m.is_locked)).toEqual([false]);

    lockResponse = () => Promise.resolve(okRes({ success: true }));
    await act(async () => {
      await result.current.toggleLock('2026-04-01', 1, true);
    });
    expect(result.current.error).toBeNull();
    expect(result.current.matches.map((m) => m.is_locked)).toEqual([true]);
  });

  test('取得の失敗が出ている間に失敗したら，両方を error で知らせる．次に成功したら取得の失敗だけを残す', async () => {
    const base = (fetch as ReturnType<typeof vi.fn>).getMockImplementation() as (url: string) => Promise<Response>;
    (fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) =>
      String(url).startsWith('/api/match-rests')
        ? Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'fail' }) } as Response)
        : base(url),
    );
    const { result } = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(result.current.error).toBe('休みの取得に失敗しました'));

    lockResponse = () => Promise.reject(new TypeError('Failed to fetch'));
    await act(() => result.current.toggleLock('2026-04-01', 1, true));
    expect(result.current.error).toBe('休みの取得に失敗しました。ロック切替に失敗しました');

    lockResponse = () => Promise.resolve(okRes({ success: true }));
    await act(() => result.current.toggleLock('2026-04-01', 1, true));
    expect(result.current.error).toBe('休みの取得に失敗しました');
  });
});

/**
 * 仕様（CSV 出力）: 今の条件の対戦がそろって表示されているときだけ出力できる．
 * 読み込み中・0 件・取得エラー（休み・団体戦を含む）・前の条件の一覧が残っている間は出力できない
 */
describe('useMatchHistoryPage: 最初の条件と canExport', () => {
  const failed = { ok: false, status: 500, json: async () => ({ error: 'fail' }) } as Response;
  const DECEMBER = { dateFrom: '2026-12-01', dateTo: '2026-12-31', playerName: '' };
  /** パスの先頭 → 応答の差し替え（無ければ成功） */
  let overrides: Record<string, () => Promise<Response>>;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    overrides = {};
    const fetchMock = setupFetch({
      players: [player('p1', 'アカ'), player('p2', 'イト')],
      matches: [matchRow({})],
      rests: [],
    });
    const base = fetchMock.getMockImplementation() as (url: string) => Promise<Response>;
    fetchMock.mockImplementation((url: string) => {
      const key = Object.keys(overrides).find((prefix) => String(url).startsWith(prefix));
      return key ? overrides[key]() : base(url);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function renderLoaded() {
    const view = renderHook(() => useMatchHistoryPage());
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    return view;
  }

  test('渡した条件で最初の取得をする', async () => {
    const { result } = renderHook(() => useMatchHistoryPage({ ...DECEMBER, playerName: 'アカ' }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.filter).toEqual({ ...DECEMBER, playerName: 'アカ' });
    const urls = (fetch as ReturnType<typeof vi.fn>).mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith('/api/matches?'));
    expect(urls).toEqual(['/api/matches?date_from=2026-12-01&date_to=2026-12-31']);
  });

  test('読み込み中は false，そろったら true', async () => {
    const { result } = renderHook(() => useMatchHistoryPage());
    expect(result.current.loading).toBe(true);
    expect(result.current.canExport).toBe(false);
    await waitFor(() => expect(result.current.canExport).toBe(true));
  });

  test.each(['/api/players', '/api/matches?', '/api/match-rests', '/api/team-matches'])(
    '%s の取得に失敗したら false',
    async (path) => {
      overrides[path] = () => Promise.resolve(failed);
      const { result } = await renderLoaded();
      expect(result.current.canExport).toBe(false);
    },
  );

  test('0 件なら false（選手名の絞り込みで 0 件になったときも）', async () => {
    const { result } = await renderLoaded();
    expect(result.current.canExport).toBe(true);
    act(() => result.current.setFilter({ dateFrom: '', dateTo: '', playerName: 'いない人' }));
    await waitFor(() => expect(result.current.matches).toEqual([]));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.canExport).toBe(false);
  });

  test('条件を変えた取得に失敗し，前の条件の一覧が残っている間は false．取り直しの途中も false で，そろえば true', async () => {
    const { result } = await renderLoaded();
    overrides['/api/matches?'] = () => Promise.resolve(failed);
    act(() => result.current.setFilter(DECEMBER));
    await waitFor(() => expect(result.current.error).toBe('対戦データの取得に失敗しました'));
    expect(result.current.matches).toHaveLength(1);
    expect(result.current.canExport).toBe(false);

    let respond: (res: Response) => void = () => {};
    overrides['/api/matches?'] = () => new Promise((resolve) => (respond = resolve));
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.loading).toBe(false);
    expect(result.current.canExport).toBe(false);

    await waitFor(() =>
      expect(
        (fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) => String(url).startsWith('/api/matches?')),
      ).toHaveLength(3),
    );
    await act(async () => respond(okRes([matchRow({ id: 'm2' })])));
    await waitFor(() => expect(result.current.canExport).toBe(true));
  });

  test('保護の切り替えの失敗だけなら true のまま', async () => {
    const { result } = await renderLoaded();
    overrides['/api/matches/lock'] = () => Promise.resolve(failed);
    await act(() => result.current.toggleLock('2026-04-01', 1, true));
    expect(result.current.error).not.toBeNull();
    expect(result.current.canExport).toBe(true);
  });
});

/** 仕様: 勝者が未記録の対戦だけを出す（枚数差だけの未記録は対象外）．期間・選手名と組み合わせられ，記録されると一覧から消える */
describe('useMatchHistoryPage: 結果が未記録の対戦だけ', () => {
  const UNRECORDED = { dateFrom: '', dateTo: '', playerName: '', unrecordedOnly: true };
  const players = [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウメ'), player('p4', 'エダ')];
  const rows = [
    matchRow({ id: 'none' }),
    matchRow({ id: 'none-other', player1_id: 'p3', player2_id: 'p4' }),
    matchRow({ id: 'no-diff', winner_id: 'p1' }),
    matchRow({ id: 'recorded', winner_id: 'p1', card_diff: 5 }),
    matchRow({ id: 'diff-only', card_diff: 5 }),
  ];

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    setupFetch({ players, matches: rows, rests: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function renderLoaded(filter: Parameters<typeof useMatchHistoryPage>[0]) {
    const view = renderHook(() => useMatchHistoryPage(filter));
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    return view;
  }
  const ids = (list: { id: string }[]) => list.map((m) => m.id);

  test('勝者が未記録の対戦だけを出し，allMatches には全部を残す', async () => {
    const { result } = await renderLoaded(UNRECORDED);
    expect(ids(result.current.matches)).toEqual(['none', 'none-other', 'diff-only']);
    expect(ids(result.current.allMatches)).toEqual(ids(rows));
    expect(result.current.canExport).toBe(true);
  });

  test('選手名・期間と組み合わせられる', async () => {
    const { result } = await renderLoaded({ dateFrom: '2026-04-01', dateTo: '2026-04-30', playerName: 'ウメ', unrecordedOnly: true });
    expect(ids(result.current.matches)).toEqual(['none-other']);
    const urls = (fetch as ReturnType<typeof vi.fn>).mock.calls.map(([url]) => String(url));
    expect(urls).toContain('/api/matches?date_from=2026-04-01&date_to=2026-04-30');
  });

  test('外すと全部の対戦に戻る', async () => {
    const { result } = await renderLoaded(UNRECORDED);
    act(() => result.current.setFilter({ dateFrom: '', dateTo: '', playerName: '' }));
    await waitFor(() => expect(ids(result.current.matches)).toEqual(ids(rows)));
  });

  test('結果が記録されると，取り直しで一覧から消える．0 件になったら CSV は出力できない', async () => {
    setupFetch({ players, matches: [matchRow({ id: 'a' }), matchRow({ id: 'b' })], rests: [] });
    const { result } = await renderLoaded(UNRECORDED);
    expect(ids(result.current.matches)).toEqual(['a', 'b']);

    const won = { winner_id: 'p1', card_diff: 3 };
    setupFetch({ players, matches: [matchRow({ id: 'a', ...won }), matchRow({ id: 'b' })], rests: [] });
    emitDbChange('matches');
    await waitFor(() => expect(ids(result.current.matches)).toEqual(['b']));
    expect(result.current.canExport).toBe(true);

    setupFetch({ players, matches: [matchRow({ id: 'a', ...won }), matchRow({ id: 'b', ...won })], rests: [] });
    emitDbChange('matches');
    await waitFor(() => expect(result.current.matches).toEqual([]));
    expect(result.current.canExport).toBe(false);
  });
});
