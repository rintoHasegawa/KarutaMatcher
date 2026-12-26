import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { REALTIME_REFRESH_DEBOUNCE_MS } from '@/constants/realtime';
import { emitDbChange } from '@/test-utils/realtime';
import type { PlayerStatistics } from '@/types/statistics';

import { useStatistics } from './use-statistics';

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは呼び出し内容の検証が
// 目的のため、グローバル fetch へ透過するモックにする。
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));
vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

function stat(overrides: Partial<PlayerStatistics> & { playerId: string }): PlayerStatistics {
  return {
    playerName: 'あ選手',
    playerNameKana: 'アセンシュ',
    isDeleted: false,
    rank: 'C',
    matchesPlayed: 3,
    wins: 2,
    losses: 1,
    unrecorded: 0,
    winRate: 66.7,
    attendanceDays: 2,
    rests: 0,
    headToHead: [],
    gradeStats: [],
    monthlyStats: [],
    ...overrides,
  };
}

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function ngRes() {
  return { ok: false, json: async () => ({}) } as Response;
}

/** /api/statistics へ渡されたクエリパラメータの一覧 */
function statisticsQueries() {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.startsWith('/api/statistics'))
    .map((url) => Object.fromEntries(new URL(url, 'http://localhost').searchParams));
}

/** 描画し，最初の取得が終わる（loading が false になる）まで待つ */
async function renderLoaded() {
  const { result, rerender } = renderHook(() => useStatistics());
  await waitFor(() => expect(result.current.loading).toBe(false));
  return { result, rerender };
}

/** 次の 1 回の取得を保留にし，後から応答を渡せるようにする */
function holdNextFetch() {
  let release!: (r: Response) => void;
  (fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(
    () =>
      new Promise<Response>((r) => {
        release = r;
      }),
  );
  return (r: Response) => release(r);
}

describe('useStatistics', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // 仕様（SPEC_01 統計画面）: 期間フィルターと選手ごとの統計テーブル
  test('マウント時に統計を取得し，既定ではアクティブな選手に絞る', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes([stat({ playerId: 'p1' })]));

    const { result } = renderHook(() => useStatistics());

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.statistics).toHaveLength(1);
    expect(result.current.statistics[0].playerId).toBe('p1');
    expect(result.current.error).toBeNull();
    expect(statisticsQueries()).toEqual([{ active: 'active' }]);
  });

  test('期間フィルターを設定すると date_from / date_to 付きで再取得する', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes([]));
    const { result } = await renderLoaded();

    act(() => result.current.setFilter({ dateFrom: '2026-04-01', dateTo: '2026-04-30' }));

    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));
    expect(statisticsQueries()[1]).toEqual({
      date_from: '2026-04-01',
      date_to: '2026-04-30',
      active: 'active',
    });
    expect(result.current.filter).toEqual({ dateFrom: '2026-04-01', dateTo: '2026-04-30' });
  });

  test('開始日だけを指定した場合は date_to を送らない', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes([]));
    const { result } = await renderLoaded();

    act(() => result.current.setFilter({ dateFrom: '2026-04-01', dateTo: '' }));

    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));
    expect(statisticsQueries()[1]).toEqual({ date_from: '2026-04-01', active: 'active' });
  });

  test('アクティブ絞り込みを変更すると再取得する', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes([]));
    const { result } = await renderLoaded();

    act(() => result.current.setActiveFilter('all'));

    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));
    expect(statisticsQueries()[1]).toEqual({ active: 'all' });
    expect(result.current.activeFilter).toBe('all');
  });

  test('フィルターを変えなければ再取得しない', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes([stat({ playerId: 'p1' })]));
    const { rerender } = await renderLoaded();

    rerender();
    rerender();

    expect(statisticsQueries()).toHaveLength(1);
  });

  test('取得に失敗するとエラーメッセージを保持する', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(ngRes());

    const { result } = await renderLoaded();
    expect(result.current.error).toBe('統計データの取得に失敗しました');
    expect(result.current.statistics).toEqual([]);
  });

  test('エラー後にフィルターを変えて取得が成功するとエラーが消える', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(ngRes());
    const { result } = renderHook(() => useStatistics());
    await waitFor(() => expect(result.current.error).toBe('統計データの取得に失敗しました'));

    fetchMock.mockResolvedValue(okRes([stat({ playerId: 'p2' })]));
    act(() => result.current.setActiveFilter('all'));

    await waitFor(() => expect(result.current.statistics).toHaveLength(1));
    expect(result.current.error).toBeNull();
  });
});

describe('useStatistics: 他の人の変更の反映（リアルタイム）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okRes([stat({ playerId: 'p1' })])));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each([['matches'], ['match_rests'], ['players'], ['grade_options'], ['grade_templates']] as const)(
    '%s が変わると今の条件のまま取り直す',
    async (table) => {
      const { result } = await renderLoaded();
      act(() => result.current.setFilter({ dateFrom: '2026-04-01', dateTo: '' }));
      await waitFor(() => expect(statisticsQueries()).toHaveLength(2));

      emitDbChange(table);
      await waitFor(() => expect(statisticsQueries()).toHaveLength(3));
      expect(statisticsQueries()[2]).toEqual({ date_from: '2026-04-01', active: 'active' });
    },
  );

  test('取り直しの間も「読み込み中」に切り替えず，今の表を出したまま差し替える', async () => {
    const { result } = await renderLoaded();

    const release = holdNextFetch();
    emitDbChange('matches');
    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));
    expect(result.current.loading).toBe(false);
    expect(result.current.statistics[0].playerId).toBe('p1');

    await act(async () => release(okRes([stat({ playerId: 'p2' })])));
    await waitFor(() => expect(result.current.statistics[0].playerId).toBe('p2'));
    expect(result.current.loading).toBe(false);
  });

  test('統計に関係しないテーブル（団体戦・メンバー）の変更では取り直さない', async () => {
    await renderLoaded();

    emitDbChange('team_matches');
    emitDbChange('memberships');
    await new Promise((r) => setTimeout(r, REALTIME_REFRESH_DEBOUNCE_MS + 100));
    expect(statisticsQueries()).toHaveLength(1);
  });

  test('参加・再接続（null）では取り直す', async () => {
    await renderLoaded();
    emitDbChange(null);
    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));
  });
});

describe('useStatistics: 古い応答', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okRes([stat({ playerId: 'p1' })])));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('条件を変えた後に古い条件の応答が届いても統計を上書きせず，新しい取得が終わるまで読み込み中のまま', async () => {
    const { result } = await renderLoaded();

    const releaseOld = holdNextFetch();
    act(() => result.current.setFilter({ dateFrom: '2026-04-01', dateTo: '' }));
    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));

    const releaseNew = holdNextFetch();
    act(() => result.current.setActiveFilter('all'));
    await waitFor(() => expect(statisticsQueries()).toHaveLength(3));

    await act(async () => releaseOld(okRes([stat({ playerId: 'old' })])));
    expect(result.current.statistics.map((s) => s.playerId)).toEqual(['p1']);
    expect(result.current.loading).toBe(true);

    await act(async () => releaseNew(okRes([stat({ playerId: 'new' })])));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.statistics.map((s) => s.playerId)).toEqual(['new']);
  });

  test('新しい条件の取得が先に終わった後に古い条件の応答が届いても，統計を上書きしない', async () => {
    const { result } = await renderLoaded();

    const releaseOld = holdNextFetch();
    act(() => result.current.setFilter({ dateFrom: '2026-04-01', dateTo: '' }));
    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(okRes([stat({ playerId: 'new' })]));
    act(() => result.current.setActiveFilter('all'));
    await waitFor(() =>
      expect(result.current.statistics.map((s) => s.playerId)).toEqual(['new']),
    );

    await act(async () => releaseOld(okRes([stat({ playerId: 'old' })])));
    expect(result.current.statistics.map((s) => s.playerId)).toEqual(['new']);
    expect(result.current.loading).toBe(false);
  });

  test('古い条件の取得が失敗しても，新しい条件の統計にエラーを出さない', async () => {
    const { result } = await renderLoaded();

    const releaseOld = holdNextFetch();
    act(() => result.current.setFilter({ dateFrom: '2026-04-01', dateTo: '' }));
    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(okRes([stat({ playerId: 'new' })]));
    act(() => result.current.setActiveFilter('all'));
    await waitFor(() =>
      expect(result.current.statistics.map((s) => s.playerId)).toEqual(['new']),
    );

    await act(async () => releaseOld(ngRes()));
    expect(result.current.error).toBeNull();
    expect(result.current.statistics.map((s) => s.playerId)).toEqual(['new']);
  });
});

/** 仕様: URL の条件で開く．CSV は，今の条件の表がそろっているときだけ出力できる */
describe('useStatistics: 最初の条件と canExport', () => {
  const DECEMBER = { dateFrom: '2026-12-01', dateTo: '2026-12-31' };

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okRes([stat({ playerId: 'p1' })])));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('渡した条件で最初の取得をし，後から渡す値が変わっても取り直さない', async () => {
    const { result, rerender } = renderHook(() => useStatistics({ ...DECEMBER, activeFilter: 'inactive' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender();
    expect(statisticsQueries()).toEqual([{ date_from: '2026-12-01', date_to: '2026-12-31', active: 'inactive' }]);
    expect(result.current.filter).toEqual(DECEMBER);
    expect(result.current.activeFilter).toBe('inactive');
  });

  test('最初の読み込み中は false，そろったら true', async () => {
    const { result } = renderHook(() => useStatistics());
    expect(result.current.canExport).toBe(false);
    await waitFor(() => expect(result.current.canExport).toBe(true));
  });

  test('0 件なら false', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes([]));
    const { result } = await renderLoaded();
    expect(result.current.canExport).toBe(false);
  });

  test.each([
    ['期間', (r: ReturnType<typeof useStatistics>) => r.setFilter(DECEMBER)],
    ['状態', (r: ReturnType<typeof useStatistics>) => r.setActiveFilter('all')],
  ])('%s を変えてから新しい表が届くまでは，一度も true にならない', async (_label, change) => {
    const seen: { canExport: boolean; id?: string }[] = [];
    const { result } = renderHook(() => {
      const value = useStatistics();
      seen.push({ canExport: value.canExport, id: value.statistics[0]?.playerId });
      return value;
    });
    await waitFor(() => expect(result.current.canExport).toBe(true));

    const release = holdNextFetch();
    seen.length = 0;
    act(() => change(result.current));
    await waitFor(() => expect(statisticsQueries()).toHaveLength(2));
    expect(result.current.canExport).toBe(false);

    await act(async () => release(okRes([stat({ playerId: 'new' })])));
    await waitFor(() => expect(result.current.canExport).toBe(true));
    expect(seen.filter((s) => s.canExport && s.id !== 'new')).toEqual([]);
  });

  test('条件を変えた取得が失敗し，前の条件の表が残っている間は false．その後の取り直しの間も false で，成功したら true', async () => {
    const { result } = await renderLoaded();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(ngRes());
    act(() => result.current.setFilter(DECEMBER));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.statistics).toHaveLength(1);
    expect(result.current.canExport).toBe(false);

    // 他の人の変更による取り直しは「読み込み中」を出さず，エラーも消えるが，表はまだ前の条件のもの
    const release = holdNextFetch();
    emitDbChange('matches');
    await waitFor(() => expect(statisticsQueries()).toHaveLength(3));
    expect(result.current.canExport).toBe(false);

    await act(async () => release(okRes([stat({ playerId: 'p2' })])));
    await waitFor(() => expect(result.current.canExport).toBe(true));
  });
});
