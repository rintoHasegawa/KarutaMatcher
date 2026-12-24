import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { REALTIME_REFRESH_DEBOUNCE_MS } from '@/constants/realtime';
import { emitDbChange } from '@/test-utils/realtime';

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは送るクエリの検証が目的のため、
// グローバル fetch へ引数をそのまま透過するモックにする（ヘッダ付与は src/lib/api/client.test.ts で検証する）
vi.mock('@/lib/api/client', async (importOriginal) => ({
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
  readApiErrorMessage: (await importOriginal<typeof import('@/lib/api/client')>()).readApiErrorMessage,
}));
vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);
const invalidateLastChanges = vi.fn();
vi.mock('@/hooks/use-last-change', () => ({
  invalidateLastChanges: (t: string) => invalidateLastChanges(t),
}));

import { usePlayers } from './use-players';

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function playerQueries() {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.startsWith('/api/players'))
    .map((url) => Object.fromEntries(new URL(url, 'http://localhost').searchParams));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okRes([{ id: 'p1', name: '山田' }])));
  invalidateLastChanges.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('usePlayers: 他の人の変更の反映（リアルタイム）', () => {
  test.each([['players'], ['grade_options'], ['grade_templates']] as const)(
    '%s が変わると今の条件のまま取り直す',
    async (table) => {
      const { result } = renderHook(() => usePlayers());
      await waitFor(() => expect(result.current.loading).toBe(false));
      act(() => result.current.setActiveFilter('all'));
      await waitFor(() => expect(playerQueries()).toHaveLength(2));

      emitDbChange(table);
      await waitFor(() => expect(playerQueries()).toHaveLength(3));
      expect(playerQueries()[2]).toEqual(playerQueries()[1]);
      expect(playerQueries()[2].active).toBe('all');
    },
  );

  test('取り直しの間も「読み込み中」に切り替えず，今の一覧を出したまま差し替える', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.players).toEqual([{ id: 'p1', name: '山田' }]);

    let release!: (r: Response) => void;
    (fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          release = r;
        }),
    );
    emitDbChange('players');
    await waitFor(() => expect(playerQueries()).toHaveLength(2));
    expect(result.current.loading).toBe(false);
    expect(result.current.players).toEqual([{ id: 'p1', name: '山田' }]);

    await act(async () => release(okRes([{ id: 'p2', name: '佐藤' }])));
    await waitFor(() => expect(result.current.players).toEqual([{ id: 'p2', name: '佐藤' }]));
    expect(result.current.loading).toBe(false);
  });

  test('選手の最終変更（だれが・いつ）のキャッシュも捨てる', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    emitDbChange('players');
    await waitFor(() => expect(invalidateLastChanges).toHaveBeenCalledWith('players'));
  });

  test('一覧に関係しないテーブル（対戦・会の設定）の変更では取り直さない', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    emitDbChange('matches');
    emitDbChange('organizations');
    await wait(REALTIME_REFRESH_DEBOUNCE_MS + 100);
    expect(playerQueries()).toHaveLength(1);
  });

  test('参加・再接続（null）では取り直す', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    emitDbChange(null);
    await waitFor(() => expect(playerQueries()).toHaveLength(2));
  });

  test('refetch（自分の操作の後の取り直し）は従来どおり読み込み中を立てる', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    let release!: (r: Response) => void;
    (fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          release = r;
        }),
    );
    act(() => {
      void result.current.refetch();
    });
    expect(result.current.loading).toBe(true);
    await act(async () => release(okRes([])));
    await waitFor(() => expect(result.current.loading).toBe(false));
  });
});

/**
 * 仕様（Issue #251）: 空白だけのキーワード（半角・全角）は検索なしとして扱い，search パラメータを送らない．
 * 前後の空白は取り除いて検索する．初回・条件変更時の取得と refetch の両方で同じ扱いにする．
 */

function fetchMock() {
  return fetch as ReturnType<typeof vi.fn>;
}

/** 選手一覧の取得 URL のクエリ（最後の呼び出し） */
function lastQuery(): URLSearchParams {
  const calls = fetchMock().mock.calls.filter((call) => String(call[0]).startsWith('/api/players?'));
  const last = calls.at(-1);
  if (!last) throw new Error('選手一覧の取得が呼ばれていません');
  return new URL(String(last[0]), 'http://localhost').searchParams;
}

function listFetchCount() {
  return fetchMock().mock.calls.filter((call) => String(call[0]).startsWith('/api/players?')).length;
}

/** search を設定し，その条件での取得が終わるまで待つ */
async function renderWithSearch(keyword: string) {
  const hook = renderHook(() => usePlayers());
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  const before = listFetchCount();
  act(() => hook.result.current.setSearch(keyword));
  await waitFor(() => expect(listFetchCount()).toBeGreaterThan(before));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}

describe('usePlayers の search パラメータ', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => [] })));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test('初回はキーワードなしで search を送らず，active=active で取得する', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const query = lastQuery();
    expect(query.has('search')).toBe(false);
    expect(query.get('active')).toBe('active');
  });

  // 仕様（Issue #326）: 並べ替えは表の側で行い，同順位は受け取った順（読みの昇順）に並べる
  test('並び順は初回も refetch も，いつも名前の昇順で取得する', async () => {
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.refetch();
    });

    expect(playerQueries()).toHaveLength(2);
    for (const query of playerQueries()) {
      expect(query).toMatchObject({ sort_field: 'name', sort_order: 'asc' });
    }
  });

  test.each([
    ['半角スペースだけ', '   '],
    ['全角スペースだけ', '\u3000\u3000'],
    ['半角・全角の混在', ' \u3000 '],
  ])('キーワードが空白だけ（%s）なら search を送らない', async (_label, keyword) => {
    const { result } = await renderWithSearch(keyword);

    expect(lastQuery().has('search')).toBe(false);
    // 入力欄の値はそのまま保つ（送るときだけ空白を除く）
    expect(result.current.search).toBe(keyword);
  });

  test.each([
    ['前後に半角スペース', '  やまだ  ', 'やまだ'],
    ['前後に全角スペース', '\u3000yamada\u3000', 'yamada'],
    ['空白なし', '山田', '山田'],
  ])('前後の空白を取り除いて search を送る（%s）', async (_label, keyword, expected) => {
    await renderWithSearch(keyword);

    expect(lastQuery().get('search')).toBe(expected);
  });

  test('refetch でも空白だけのキーワードなら search を送らない', async () => {
    const { result } = await renderWithSearch('\u3000 ');
    const before = listFetchCount();

    await act(async () => {
      await result.current.refetch();
    });

    expect(listFetchCount()).toBe(before + 1);
    expect(lastQuery().has('search')).toBe(false);
  });

  test('refetch でも前後の空白を取り除いて search を送る', async () => {
    const { result } = await renderWithSearch(' たなか\u3000');
    const before = listFetchCount();

    await act(async () => {
      await result.current.refetch();
    });

    expect(listFetchCount()).toBe(before + 1);
    expect(lastQuery().get('search')).toBe('たなか');
  });
});

/**
 * 取得失敗時: 通信エラー（apiFetch が reject）や本文が JSON でない失敗応答でも
 * 「読み込み中」のまま固まらず，定型のエラーメッセージを出す．
 * また，条件を変えた後に古い条件の応答本文が遅れて届いても，新しい一覧を上書きしない．
 */
describe('usePlayers: 取得失敗と古い応答', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test('通信エラーで取得できないと読み込み中を解除し，エラーを表示する', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('選手の取得に失敗しました');
  });

  test('失敗応答の本文が JSON でなくても読み込み中を解除し，定型のエラーを表示する', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 })),
    );
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('選手の取得に失敗しました');
  });

  test('refetch が通信エラーになっても読み込み中を解除し，エラーを表示する', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okRes([])));
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    fetchMock().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBe('選手の取得に失敗しました');
  });

  test('古い条件の応答本文が後から届いても，新しい条件の一覧を上書きしない', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okRes([])));
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let releaseOld!: (data: unknown) => void;
    fetchMock().mockResolvedValueOnce({
      ok: true,
      json: () =>
        new Promise((r) => {
          releaseOld = r;
        }),
    } as Response);
    act(() => result.current.setSearch('古い'));
    await waitFor(() => expect(releaseOld).toBeDefined());

    fetchMock().mockResolvedValueOnce(okRes([{ id: 'new', name: '新しい' }]));
    act(() => result.current.setSearch('新しい'));
    await waitFor(() => expect(result.current.players).toEqual([{ id: 'new', name: '新しい' }]));

    await act(async () => releaseOld([{ id: 'old', name: '古い' }]));
    expect(result.current.players).toEqual([{ id: 'new', name: '新しい' }]);
  });

  test('取り直し（refetch）の応答前に条件を変えたら，遅れて届いた古い条件の応答で新しい一覧を上書きしない', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okRes([])));
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let releaseOld!: (res: Response) => void;
    fetchMock().mockImplementationOnce(() => new Promise<Response>((r) => (releaseOld = r)));
    act(() => {
      void result.current.refetch();
    });
    await waitFor(() => expect(releaseOld).toBeDefined());

    fetchMock().mockResolvedValueOnce(okRes([{ id: 'new', name: '新しい' }]));
    act(() => result.current.setSearch('新しい'));
    await waitFor(() => expect(result.current.players).toEqual([{ id: 'new', name: '新しい' }]));

    await act(async () => releaseOld(okRes([{ id: 'old', name: '古い' }])));
    expect(result.current.players).toEqual([{ id: 'new', name: '新しい' }]);
    expect(result.current.loading).toBe(false);
  });

  test('条件を変える前に受け取った refetch を後から呼んでも，今の条件で取り直す', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okRes([])));
    const { result } = renderHook(() => usePlayers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    // 削除の応答を待つ間に絞り込みを変えると，削除を押した時点の refetch が後から呼ばれる
    const oldRefetch = result.current.refetch;
    act(() => result.current.setActiveFilter('all'));
    await waitFor(() => expect(listFetchCount()).toBe(2));
    act(() => {
      void oldRefetch();
    });
    await waitFor(() => expect(listFetchCount()).toBe(3));

    expect(lastQuery().get('active')).toBe('all');
    await waitFor(() => expect(result.current.loading).toBe(false));
  });
});
