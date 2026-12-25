import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_NO_MESSAGES } from '@/constants/messages';
import { emitDbChange, resetFormShareMock, sentFormShares } from '@/test-utils/realtime';
import { localToday } from '@/utils/local-date';

import { useMatchAdd } from './use-match-add';

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは HTTP 呼び出し内容の
// 検証が目的のため、グローバル fetch へ引数をそのまま透過するモックにする
// （x-org-id 付与自体は src/lib/api/client.test.ts で検証する）。
vi.mock('@/lib/api/client', async (importOriginal) => ({
  // エラー本文の整形は実物を使う（非 JSON 応答の扱いも含めて検証するため）
  readApiErrorMessage: (await importOriginal<typeof import('@/lib/api/client')>()).readApiErrorMessage,
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

type Player = { id: string; name: string; name_kana: string; rank: string; deleted_at: string | null };

function player(id: string, name: string): Player {
  return { id, name, name_kana: name, rank: 'C', deleted_at: null };
}

const PLAYERS = [player('p1', 'あ選手'), player('p2', 'い選手'), player('p3', 'う選手')];

// 仕様（Issue #196）: 初期の日付はローカル時刻（利用者のブラウザ）の今日
const TODAY = localToday();
const OTHER_DATE = '2026-04-01';

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function ngRes(data: unknown = { error: '失敗しました' }) {
  return { ok: false, json: async () => data } as Response;
}

/**
 * 選手一覧 GET と 次の試合番号 GET を仕込む。
 * nextNoByDate に無い日付は取得失敗（ok: false）として扱う。
 * 書き込み系（POST /api/matches 等）は既定で成功にする。
 */
function setupFetch(opts: {
  nextNoByDate: Record<string, number>;
  created?: { id: string }[];
}) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.startsWith('/api/matches/next-match-no')) {
      const date = new URL(path, 'http://localhost').searchParams.get('date') ?? '';
      const no = opts.nextNoByDate[date];
      return Promise.resolve(no == null ? ngRes() : okRes({ matchNo: no }));
    }
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(PLAYERS));
    if (path === '/api/matches' && init?.method === 'POST') {
      return Promise.resolve(okRes(opts.created ?? [{ id: 'm1' }]));
    }
    return Promise.resolve(okRes({ success: true }));
  });
  return fetchMock;
}

/** 次の試合番号 API の呼び出し一覧 */
function nextNoCalls() {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) =>
    String(url).startsWith('/api/matches/next-match-no'),
  );
}

/**
 * 以降の次の試合番号 GET の応答を保留にする（resolvers[i] で i 番目の要求に応答する）。
 * それ以外の要求は元の実装に委ねる。
 */
function deferNextNo(fetchMock: ReturnType<typeof vi.fn>) {
  const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
  const resolvers: ((res: Response) => void)[] = [];
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (String(url).startsWith('/api/matches/next-match-no')) {
      return new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      });
    }
    return base(url, init);
  });
  return { resolvers };
}

/** POST /api/matches に渡されたリクエストボディ */
function postBodies(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(([url, init]) => String(url) === '/api/matches' && (init as RequestInit | undefined)?.method === 'POST')
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

/** PUT /api/matches/:id に渡された [id, body] の一覧（結果は POST で送るため，呼ばれないことの確認に使う） */
function putCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(([url, init]) => String(url).startsWith('/api/matches/') && (init as RequestInit | undefined)?.method === 'PUT')
    .map(([url, init]) => [String(url), JSON.parse(String((init as RequestInit).body))] as const);
}

describe('useMatchAdd', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function renderLoaded(nextNoByDate: Record<string, number>, created?: { id: string }[]) {
    const fetchMock = setupFetch({ nextNoByDate, created });
    const view = renderHook(() => useMatchAdd());
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    return { ...view, fetchMock };
  }

  // 仕様: 「試合番号は日付選択時に自動採番（末尾追加）され，手動変更も可能」
  // （SPEC_01 対戦履歴閲覧 / 対戦履歴の手入力追加）
  describe('試合番号の自動採番', () => {
    test('初期表示では当日の次の試合番号が反映される', async () => {
      const { result } = await renderLoaded({ [TODAY]: 3 });

      await waitFor(() => expect(result.current.matchNo).toBe(3));
      expect(result.current.date).toBe(TODAY);
    });

    test('入力上限（maxMatchNo）は次の試合番号＝末尾追加の番号になる', async () => {
      const { result } = await renderLoaded({ [TODAY]: 3 });

      await waitFor(() => expect(result.current.maxMatchNo).toBe(3));
    });

    // 仕様: 取得失敗時は番号を未取得（空欄）として扱い，番号欄の横にエラーを表示する
    test('番号の取得に失敗すると試合番号・上限ともに未取得（null）となりエラーが設定される', async () => {
      // 次の試合番号 API が失敗する（= 取得値なし）ケース
      const { result } = await renderLoaded({});

      await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));
      expect(result.current.matchNo).toBeNull();
      expect(result.current.maxMatchNo).toBeNull();
      // 保存エラーとは別に持つ
      expect(result.current.error).toBeNull();
    });

    test('番号を取得できた場合は matchNoError は null', async () => {
      const { result } = await renderLoaded({ [TODAY]: 3 });

      await waitFor(() => expect(result.current.matchNo).toBe(3));
      expect(result.current.matchNoError).toBeNull();
    });

    test('日付を変更すると，その日付の次の試合番号へ追従する', async () => {
      const { result } = await renderLoaded({ [TODAY]: 3, [OTHER_DATE]: 7 });
      await waitFor(() => expect(result.current.matchNo).toBe(3));

      act(() => result.current.setDate(OTHER_DATE));

      await waitFor(() => expect(result.current.matchNo).toBe(7));
      expect(result.current.maxMatchNo).toBe(7);
      expect(result.current.date).toBe(OTHER_DATE);
    });

    test('日付を変更した後の手動入力が，取得値の反映で上書きされない', async () => {
      const { result } = await renderLoaded({ [TODAY]: 3, [OTHER_DATE]: 7 });
      await waitFor(() => expect(result.current.matchNo).toBe(3));

      act(() => result.current.setDate(OTHER_DATE));
      await waitFor(() => expect(result.current.matchNo).toBe(7));

      // 途中挿入したいので手動で 2 に変更する（仕様: 手動変更も可能）
      act(() => result.current.setMatchNo(2));

      expect(result.current.matchNo).toBe(2);
      // 追加の再レンダーが起きても手入力は保持される
      act(() => result.current.addPair('p1', 'p2'));
      expect(result.current.matchNo).toBe(2);
      expect(result.current.maxMatchNo).toBe(7);
    });

    // 仕様: 手動で番号を変更した後に日付を切り替えた場合は，手動の番号を捨てて
    // 切り替え先の日付の自動採番へ戻す（切り替え先の次の番号が偶然同じでも同様）
    test('手動入力後に日付を切り替えると，次の番号が同値でも切り替え先の自動採番へ戻る', async () => {
      const { result } = await renderLoaded({ [TODAY]: 3, [OTHER_DATE]: 3 });
      await waitFor(() => expect(result.current.matchNo).toBe(3));

      act(() => result.current.setMatchNo(1));
      expect(result.current.matchNo).toBe(1);
      act(() => result.current.setDate(OTHER_DATE));

      // 別日付の取得完了を待つ（API 呼び出しが 2 回目まで到達したことで確認する）
      await waitFor(() => expect(nextNoCalls()).toHaveLength(2));

      await waitFor(() => expect(result.current.matchNo).toBe(3));
      expect(result.current.maxMatchNo).toBe(3);
    });

    test('手動入力後に日付を切り替えると，切り替え先の異なる自動採番へ戻る', async () => {
      const { result } = await renderLoaded({ [TODAY]: 3, [OTHER_DATE]: 7 });
      await waitFor(() => expect(result.current.matchNo).toBe(3));

      act(() => result.current.setMatchNo(2));
      act(() => result.current.setDate(OTHER_DATE));

      await waitFor(() => expect(result.current.matchNo).toBe(7));
      expect(result.current.maxMatchNo).toBe(7);
    });

    test('手動入力後に別日付へ切り替えて元の日付に戻すと，元の日付の自動採番へ戻る', async () => {
      const { result } = await renderLoaded({ [TODAY]: 3, [OTHER_DATE]: 3 });
      await waitFor(() => expect(result.current.matchNo).toBe(3));

      act(() => result.current.setDate(OTHER_DATE));
      await waitFor(() => expect(nextNoCalls()).toHaveLength(2));
      await waitFor(() => expect(result.current.matchNo).toBe(3));
      act(() => result.current.setMatchNo(1));

      act(() => result.current.setDate(TODAY));
      await waitFor(() => expect(nextNoCalls()).toHaveLength(3));

      await waitFor(() => expect(result.current.matchNo).toBe(3));
    });

    // 仕様: 取得失敗時は前の日付の番号や入力上限を引き継がない
    test('日付変更後の番号取得に失敗した場合は未取得（null）となりエラーが設定される', async () => {
      const { result } = await renderLoaded({ [TODAY]: 4 });
      await waitFor(() => expect(result.current.matchNo).toBe(4));

      // OTHER_DATE は nextNoByDate に無いため取得失敗になる
      act(() => result.current.setDate(OTHER_DATE));
      await waitFor(() => expect(nextNoCalls()).toHaveLength(2));

      await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));
      expect(result.current.matchNo).toBeNull();
      expect(result.current.maxMatchNo).toBeNull();
    });

    test('取得失敗の日付から取得できる日付へ切り替えるとエラーが消え番号が反映される', async () => {
      const { result } = await renderLoaded({ [OTHER_DATE]: 6 });
      await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));

      act(() => result.current.setDate(OTHER_DATE));

      await waitFor(() => expect(result.current.matchNo).toBe(6));
      expect(result.current.matchNoError).toBeNull();
      expect(result.current.maxMatchNo).toBe(6);
    });

    // 仕様: 取得中は番号を未取得として扱い，前の日付の番号や入力上限を引き継がない
    test('日付切り替え後の取得中は前の日付の番号・上限を引き継がず未取得（null）となる', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 4 });
      await waitFor(() => expect(result.current.matchNo).toBe(4));

      const pending = deferNextNo(fetchMock);
      act(() => result.current.setDate(OTHER_DATE));

      expect(result.current.matchNo).toBeNull();
      expect(result.current.maxMatchNo).toBeNull();
      expect(result.current.matchNoError).toBeNull();

      // 応答が届くと切り替え先の番号が反映される
      await waitFor(() => expect(pending.resolvers).toHaveLength(1));
      await act(async () => {
        pending.resolvers[0](okRes({ matchNo: 9 }));
      });
      await waitFor(() => expect(result.current.matchNo).toBe(9));
      expect(result.current.maxMatchNo).toBe(9);
    });

    test('日付切り替え前の古い応答が後から届いても切り替え先の番号を上書きしない', async () => {
      const fetchMock = setupFetch({ nextNoByDate: {} });
      const pending = deferNextNo(fetchMock);
      const { result } = renderHook(() => useMatchAdd());
      await waitFor(() => expect(result.current.loading).toBe(false));
      // TODAY の要求が保留中
      await waitFor(() => expect(pending.resolvers).toHaveLength(1));

      act(() => result.current.setDate(OTHER_DATE));
      await waitFor(() => expect(pending.resolvers).toHaveLength(2));

      // 新しい日付（OTHER_DATE）の応答が先に届く
      await act(async () => {
        pending.resolvers[1](okRes({ matchNo: 7 }));
      });
      await waitFor(() => expect(result.current.matchNo).toBe(7));

      // 古い日付（TODAY）の応答が後から届く
      await act(async () => {
        pending.resolvers[0](okRes({ matchNo: 2 }));
      });

      expect(result.current.matchNo).toBe(7);
      expect(result.current.maxMatchNo).toBe(7);
      expect(result.current.date).toBe(OTHER_DATE);
    });

    test('日付切り替え前の古い失敗応答が後から届いてもエラーにしない', async () => {
      const fetchMock = setupFetch({ nextNoByDate: {} });
      const pending = deferNextNo(fetchMock);
      const { result } = renderHook(() => useMatchAdd());
      await waitFor(() => expect(result.current.loading).toBe(false));
      await waitFor(() => expect(pending.resolvers).toHaveLength(1));

      act(() => result.current.setDate(OTHER_DATE));
      await waitFor(() => expect(pending.resolvers).toHaveLength(2));
      await act(async () => {
        pending.resolvers[1](okRes({ matchNo: 7 }));
      });
      await waitFor(() => expect(result.current.matchNo).toBe(7));

      await act(async () => {
        pending.resolvers[0](ngRes());
      });

      expect(result.current.matchNo).toBe(7);
      expect(result.current.matchNoError).toBeNull();
    });

    test('手動入力後に他の操作で再レンダーされても番号は保持される', async () => {
      const { result } = await renderLoaded({ [TODAY]: 5 });
      await waitFor(() => expect(result.current.matchNo).toBe(5));

      act(() => result.current.setMatchNo(1));
      act(() => result.current.addPair('p1', 'p2'));
      act(() => result.current.addPair('p3', 'p2'));
      act(() => result.current.removePair(1));

      expect(result.current.matchNo).toBe(1);
    });
  });

  describe('保存', () => {
    // 仕様: 「既存の試合番号と重複する場合は，既存の番号を自動で繰り下げて途中挿入する」
    test('手動で指定した試合番号と日付で，繰り下げ指定つきで保存される', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 3 }, [{ id: 'm1' }]);
      await waitFor(() => expect(result.current.matchNo).toBe(3));

      act(() => result.current.addPair('p1', 'p2'));
      act(() => result.current.setMatchNo(2));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(true);
      const bodies = postBodies(fetchMock);
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toMatchObject({
        date: TODAY,
        matchNo: 2,
        shiftExisting: true,
      });
      expect(bodies[0].pairs).toEqual([
        expect.objectContaining({ player1Id: 'p1', player2Id: 'p2', player1Rank: 'C', player2Rank: 'C' }),
      ]);
    });

    // 仕様: 未取得の間は保存をできなくする（誤った番号で既存の番号を繰り下げないため）
    test('番号の取得に失敗している間は保存せず notReady エラーで false を返す', async () => {
      const { result, fetchMock } = await renderLoaded({});
      await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));
      act(() => result.current.addPair('p1', 'p2'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(false);
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.notReady);
      expect(postBodies(fetchMock)).toHaveLength(0);
    });

    test('番号の取得中（応答保留）は保存せず notReady エラーで false を返す', async () => {
      const fetchMock = setupFetch({ nextNoByDate: {} });
      const pending = deferNextNo(fetchMock);
      const { result } = renderHook(() => useMatchAdd());
      await waitFor(() => expect(result.current.loading).toBe(false));
      await waitFor(() => expect(pending.resolvers).toHaveLength(1));

      expect(result.current.matchNo).toBeNull();
      act(() => result.current.addPair('p1', 'p2'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(false);
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.notReady);
      expect(postBodies(fetchMock)).toHaveLength(0);
    });

    test('日付切り替え直後の取得中は前の日付の番号で保存しない', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 4 });
      await waitFor(() => expect(result.current.matchNo).toBe(4));
      act(() => result.current.addPair('p1', 'p2'));

      deferNextNo(fetchMock);
      act(() => result.current.setDate(OTHER_DATE));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(false);
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.notReady);
      expect(postBodies(fetchMock)).toHaveLength(0);
    });

    // 仕様: 勝敗・枚差は対戦の作成と同じリクエスト（POST /api/matches の各ペアの winnerId・cardDiff）で
    // 保存する．未指定は未記録（null）．作成と結果更新を分けない（PUT を呼ばない）
    test('勝敗・枚差は作成と同じ POST の各ペアに含めて送り，未入力のペアは null で送る', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 1 }, [{ id: 'm1' }, { id: 'm2' }]);
      await waitFor(() => expect(result.current.matchNo).toBe(1));

      act(() => result.current.addPair('p1', 'p2'));
      act(() => result.current.addPair('p3', 'p1'));
      act(() => result.current.updatePair(0, 'winnerId', 'p1'));
      act(() => result.current.updatePair(0, 'cardDiff', '5'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(true);
      const bodies = postBodies(fetchMock);
      expect(bodies).toHaveLength(1);
      expect(bodies[0].pairs).toEqual([
        expect.objectContaining({ player1Id: 'p1', player2Id: 'p2', winnerId: 'p1', cardDiff: 5 }),
        expect.objectContaining({ player1Id: 'p3', player2Id: 'p1', winnerId: null, cardDiff: null }),
      ]);
      expect(putCalls(fetchMock)).toHaveLength(0);
    });

    test('枚数差 0 は未記録ではなく数値 0 として送る', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 1 });
      await waitFor(() => expect(result.current.matchNo).toBe(1));
      act(() => result.current.addPair('p1', 'p2'));
      act(() => result.current.updatePair(0, 'winnerId', 'p2'));
      act(() => result.current.updatePair(0, 'cardDiff', '0'));

      await act(async () => {
        await result.current.save();
      });

      expect(postBodies(fetchMock)[0].pairs[0]).toMatchObject({ winnerId: 'p2', cardDiff: 0 });
      expect(putCalls(fetchMock)).toHaveLength(0);
    });

    test('勝者を選び直して空にしたペアは winnerId を null で送る', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 1 });
      await waitFor(() => expect(result.current.matchNo).toBe(1));
      act(() => result.current.addPair('p1', 'p2'));
      act(() => result.current.updatePair(0, 'winnerId', 'p1'));
      act(() => result.current.updatePair(0, 'winnerId', ''));

      await act(async () => {
        await result.current.save();
      });

      expect(postBodies(fetchMock)[0].pairs[0]).toMatchObject({ winnerId: null, cardDiff: null });
    });

    test('ペアが 1 つも無い場合は保存せずエラーを返す', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 1 });
      await waitFor(() => expect(result.current.matchNo).toBe(1));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(false);
      expect(result.current.error).toBe('ペアを1つ以上追加してください');
      expect(postBodies(fetchMock)).toHaveLength(0);
    });

    test('保存 API が失敗するとエラーメッセージを保持して false を返す', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 1 });
      await waitFor(() => expect(result.current.matchNo).toBe(1));
      act(() => result.current.addPair('p1', 'p2'));

      fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        if (String(url) === '/api/matches' && init?.method === 'POST') {
          return Promise.resolve(ngRes({ error: '試合番号が不正です' }));
        }
        return Promise.resolve(okRes([]));
      });

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(false);
      expect(result.current.error).toBe('試合番号が不正です');
      expect(result.current.saving).toBe(false);
      expect(putCalls(fetchMock)).toHaveLength(0);
    });

    // 作成 API は枚数差 0〜MAX_CARD_DIFF 以外を 400 で拒否するが，結果編集（useMatchEdit）と同じ
    // 検証を送信前にも行い，具体的なメッセージをすぐ出す
    test('枚数差が上限を超えると対戦を作成せずエラーで false を返す', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 1 });
      await waitFor(() => expect(result.current.matchNo).toBe(1));
      act(() => result.current.addPair('p1', 'p2'));
      act(() => result.current.updatePair(0, 'winnerId', 'p1'));
      act(() => result.current.updatePair(0, 'cardDiff', '51'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(false);
      expect(result.current.error).toBe('枚数差は0〜50の整数で入力してください');
      expect(result.current.saving).toBe(false);
      expect(postBodies(fetchMock)).toHaveLength(0);
      expect(putCalls(fetchMock)).toHaveLength(0);
    });

    test('枚数差が上限ちょうどなら保存される', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 1 });
      await waitFor(() => expect(result.current.matchNo).toBe(1));
      act(() => result.current.addPair('p1', 'p2'));
      act(() => result.current.updatePair(0, 'cardDiff', '50'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(true);
      expect(postBodies(fetchMock)[0].pairs[0]).toMatchObject({ winnerId: null, cardDiff: 50 });
      expect(putCalls(fetchMock)).toHaveLength(0);
    });

    test('保存 API の失敗応答が JSON でなくても定型のエラーメッセージを表示する', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 1 });
      await waitFor(() => expect(result.current.matchNo).toBe(1));
      act(() => result.current.addPair('p1', 'p2'));

      fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        if (String(url) === '/api/matches' && init?.method === 'POST') {
          return Promise.resolve({
            ok: false,
            json: async () => {
              throw new SyntaxError('Unexpected token < in JSON at position 0');
            },
          } as unknown as Response);
        }
        return Promise.resolve(okRes([]));
      });

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.save();
      });

      expect(ok).toBe(false);
      expect(result.current.error).toBe('保存に失敗しました');
    });
  });

  describe('選手一覧', () => {
    test('アクティブな選手のみを取得する', async () => {
      const { result, fetchMock } = await renderLoaded({ [TODAY]: 1 });

      expect(result.current.players.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
      const playerCalls = fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/players'));
      expect(playerCalls).toHaveLength(1);
      expect(String(playerCalls[0][0])).toContain('active=active');
    });

    test('ペアに使用済みの選手は usedPlayerIds に入る', async () => {
      const { result } = await renderLoaded({ [TODAY]: 1 });

      act(() => result.current.addPair('p1', 'p2'));

      expect([...result.current.usedPlayerIds].sort()).toEqual(['p1', 'p2']);
    });
  });
});

// 仕様（SPEC_01「フォーム送信の二重送信防止」/ Issue #95）:
// 連打で save が複数回呼ばれても POST は 1 回だけ。成功して遷移する経路では送信中を解除せず，
// 失敗時（res.ok が false・通信エラー）は解除して再送信できる状態に戻す
describe('useMatchAdd: 二重送信の防止', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  /** POST /api/matches の応答だけを差し替える（他は setupFetch の既定どおり） */
  function overridePost(fetchMock: ReturnType<typeof vi.fn>, post: () => Promise<Response>) {
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (String(url) === '/api/matches' && init?.method === 'POST') return post();
      return base(url, init);
    });
  }

  async function renderWithPair() {
    const fetchMock = setupFetch({ nextNoByDate: { [TODAY]: 1 }, created: [{ id: 'm1' }] });
    const view = renderHook(() => useMatchAdd());
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    act(() => view.result.current.addPair('p1', 'p2'));
    return { ...view, fetchMock };
  }

  test('同一ティックで save を 2 回呼んでも POST は 1 回だけで，2 回目は false を返す', async () => {
    const { result, fetchMock } = await renderWithPair();
    const pending = deferred<Response>();
    overridePost(fetchMock, () => pending.promise);

    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = result.current.save();
      second = result.current.save();
    });

    expect(await second).toBe(false);
    expect(postBodies(fetchMock)).toHaveLength(1);

    await act(async () => {
      pending.resolve(okRes([{ id: 'm1' }]));
      expect(await first).toBe(true);
    });
    expect(postBodies(fetchMock)).toHaveLength(1);
  });

  test('送信中（再レンダリング後）に save を再度呼んでも POST は増えない', async () => {
    const { result, fetchMock } = await renderWithPair();
    const pending = deferred<Response>();
    overridePost(fetchMock, () => pending.promise);

    let first!: Promise<boolean>;
    act(() => {
      first = result.current.save();
    });
    await waitFor(() => expect(result.current.saving).toBe(true));

    let second: boolean | undefined;
    await act(async () => {
      second = await result.current.save();
    });

    expect(second).toBe(false);
    expect(postBodies(fetchMock)).toHaveLength(1);

    await act(async () => {
      pending.resolve(okRes([{ id: 'm1' }]));
      await first;
    });
  });

  test('保存に成功しても送信中のまま（遷移完了まで再送信できない）', async () => {
    const { result, fetchMock } = await renderWithPair();

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.save();
    });

    expect(ok).toBe(true);
    expect(result.current.saving).toBe(true);

    let again: boolean | undefined;
    await act(async () => {
      again = await result.current.save();
    });
    expect(again).toBe(false);
    expect(postBodies(fetchMock)).toHaveLength(1);
  });

  test('POST が失敗（res.ok が false）すると送信中が解除され，再送信できる', async () => {
    const { result, fetchMock } = await renderWithPair();
    overridePost(fetchMock, () => Promise.resolve(ngRes({ error: '保存できません' })));

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.save();
    });
    expect(ok).toBe(false);
    expect(result.current.saving).toBe(false);
    expect(result.current.error).toBe('保存できません');

    overridePost(fetchMock, () => Promise.resolve(okRes([{ id: 'm1' }])));
    let retried: boolean | undefined;
    await act(async () => {
      retried = await result.current.save();
    });

    expect(retried).toBe(true);
    expect(postBodies(fetchMock)).toHaveLength(2);
  });

  test('通信エラー（fetch が reject）でも送信中が解除され，再送信できる', async () => {
    const { result, fetchMock } = await renderWithPair();
    overridePost(fetchMock, () => Promise.reject(new Error('network down')));

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.save();
    });
    expect(ok).toBe(false);
    expect(result.current.saving).toBe(false);
    expect(result.current.error).toBe('network down');

    overridePost(fetchMock, () => Promise.resolve(okRes([{ id: 'm1' }])));
    let retried: boolean | undefined;
    await act(async () => {
      retried = await result.current.save();
    });
    expect(retried).toBe(true);
  });

  test('ペア未追加の入力エラーでは送信中にならず，ペア追加後に保存できる', async () => {
    const fetchMock = setupFetch({ nextNoByDate: { [TODAY]: 1 } });
    const { result } = renderHook(() => useMatchAdd());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.save();
    });
    expect(result.current.saving).toBe(false);

    act(() => result.current.addPair('p1', 'p2'));
    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.save();
    });
    expect(ok).toBe(true);
    expect(postBodies(fetchMock)).toHaveLength(1);
  });
});

// 仕様（Issue #258）: 「対戦履歴の追加」の入力途中は共有せず，保存結果の反映だけとする（選手の候補と次の試合番号を取り直す）
describe('useMatchAdd: ほかの人の変更', () => {
  beforeEach(() => {
    resetFormShareMock();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function renderWithPlayers() {
    const fetchMock = setupFetch({ nextNoByDate: { [TODAY]: 3 } });
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    const server: { respond: () => Response | Promise<Response> } = { respond: () => okRes(PLAYERS) };
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      String(url).startsWith('/api/players') ? Promise.resolve(server.respond()) : base(url, init),
    );
    const { result } = renderHook(() => useMatchAdd());
    await waitFor(() => expect(result.current.matchNo).toBe(3));
    await waitFor(() => expect(result.current.players).toHaveLength(3));
    return { result, server };
  }

  test('入力途中の内容を送らない', async () => {
    const { result } = await renderWithPlayers();
    act(() => result.current.addPair('p1', 'p2'));
    act(() => result.current.updatePair(0, 'note', 'メモ'));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));
    expect(sentFormShares()).toEqual([]);
  });

  test('選手が変わったら候補を取り直し，入力途中のペアと，そのペアの選手は残す', async () => {
    const { result, server } = await renderWithPlayers();
    act(() => result.current.addPair('p1', 'p2'));
    // p2（ペアに入っている）と p3（入っていない）が削除され，p4 が増えた
    server.respond = () => okRes([PLAYERS[0], player('p4', 'え選手')]);
    emitDbChange('players');

    await waitFor(() => expect(result.current.players.map((p) => p.id).sort()).toEqual(['p1', 'p2', 'p4']));
    expect(result.current.pairs).toEqual([expect.objectContaining({ player1Id: 'p1', player2Id: 'p2' })]);
    expect(result.current.loading).toBe(false);
  });

  /** 以降の選手の取得を保留にする（releases[i] で i 番目の取得に応答する） */
  function deferPlayers(server: { respond: () => Response | Promise<Response> }) {
    const releases: ((res: Response) => void)[] = [];
    server.respond = () => new Promise<Response>((resolve) => releases.push(resolve));
    return releases;
  }

  test('候補の取り直し中に追加したペアの選手は，取り直した候補に居なくても残し，元の級で保存する', async () => {
    const { result, server } = await renderWithPlayers();
    const releases = deferPlayers(server);
    emitDbChange('players');
    await waitFor(() => expect(releases).toHaveLength(1));

    act(() => result.current.addPair('p1', 'p2'));
    await act(async () => releases[0](okRes([PLAYERS[0], PLAYERS[2]])));

    expect(result.current.players.map((p) => p.id).sort()).toEqual(['p1', 'p2', 'p3']);
    await act(() => result.current.save());
    expect(postBodies(fetch as ReturnType<typeof vi.fn>)).toEqual([
      expect.objectContaining({ pairs: [expect.objectContaining({ player1Rank: 'C', player2Rank: 'C' })] }),
    ]);
  });

  test('1 人目に選んだ選手が候補から外れた後にペアにしても，名前を残し元の級で保存する', async () => {
    const { result, server } = await renderWithPlayers();
    server.respond = () => okRes([PLAYERS[0], PLAYERS[2]]);
    emitDbChange('players');
    await waitFor(() => expect(result.current.players.map((p) => p.id)).toEqual(['p1', 'p3']));

    act(() => result.current.addPair('p2', 'p1'));
    expect(result.current.players.find((p) => p.id === 'p2')?.name).toBe('い選手');
    await act(() => result.current.save());
    expect(postBodies(fetch as ReturnType<typeof vi.fn>)).toEqual([
      expect.objectContaining({ pairs: [expect.objectContaining({ player1Rank: 'C', player2Rank: 'C' })] }),
    ]);
  });

  test('候補の取り直しの応答が逆順に届いても，古い候補で上書きしない', async () => {
    const { result, server } = await renderWithPlayers();
    const releases = deferPlayers(server);
    emitDbChange('players');
    await waitFor(() => expect(releases).toHaveLength(1));
    emitDbChange('players');
    await waitFor(() => expect(releases).toHaveLength(2));

    await act(async () => releases[1](okRes([...PLAYERS, player('p4', 'え選手')])));
    await act(async () => releases[0](okRes(PLAYERS)));
    expect(result.current.players.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  test('取り直しに失敗したら，今の候補を残してエラーを出さない', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, server } = await renderWithPlayers();
    server.respond = () => ngRes();
    emitDbChange('players');
    await waitFor(() => expect(spy).toHaveBeenCalledWith('Failed to refresh players:', expect.anything()));
    expect(result.current.players).toHaveLength(3);
    expect(result.current.error).toBeNull();
  });

  // 仕様（SPEC_01）: 途中挿入か末尾への追加だけ．末尾の番号を超えると番号が飛ぶ
  test('試合番号が上限（末尾の番号）を超えていたら保存せず，上限に直せば保存できる', async () => {
    const fetchMock = setupFetch({ nextNoByDate: { [TODAY]: 3 } });
    const { result } = renderHook(() => useMatchAdd());
    await waitFor(() => expect(result.current.matchNo).toBe(3));
    await waitFor(() => expect(result.current.players).toHaveLength(3));
    act(() => result.current.addPair('p1', 'p2'));
    act(() => result.current.setMatchNo(4));

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.save();
    });
    expect(ok).toBe(false);
    expect(postBodies(fetchMock)).toEqual([]);
    expect(result.current.error).toBe('試合番号は3以下で入力してください');
    expect(result.current.pairs).toHaveLength(1);

    act(() => result.current.setMatchNo(3));
    await act(() => result.current.save());
    expect(postBodies(fetchMock)).toEqual([expect.objectContaining({ matchNo: 3 })]);
  });

  describe('ほかの人が対戦を保存・削除したときの試合番号', () => {
    async function renderWithNextNo(initial: number) {
      const nextNoByDate: Record<string, number> = { [TODAY]: initial };
      const fetchMock = setupFetch({ nextNoByDate });
      const { result } = renderHook(() => useMatchAdd());
      await waitFor(() => expect(result.current.matchNo).toBe(initial));
      await waitFor(() => expect(result.current.players).toHaveLength(3));
      return { result, fetchMock, nextNoByDate };
    }

    test('番号を触っていなければ新しい末尾に進み，ほかの人の試合を繰り下げずに保存する', async () => {
      const { result, fetchMock, nextNoByDate } = await renderWithNextNo(3);
      act(() => result.current.addPair('p1', 'p2'));
      nextNoByDate[TODAY] = 4;
      emitDbChange('matches');

      await waitFor(() => expect(result.current.matchNo).toBe(4));
      expect(result.current.maxMatchNo).toBe(4);
      await act(() => result.current.save());
      expect(postBodies(fetchMock)).toEqual([expect.objectContaining({ date: TODAY, matchNo: 4 })]);
      expect(result.current.pairs).toHaveLength(1);
    });

    test('手動で選んだ途中の番号は保ち，上限だけを新しい末尾に進める', async () => {
      const { result, nextNoByDate } = await renderWithNextNo(3);
      act(() => result.current.setMatchNo(2));
      nextNoByDate[TODAY] = 4;
      emitDbChange('matches');

      await waitFor(() => expect(result.current.maxMatchNo).toBe(4));
      expect(result.current.matchNo).toBe(2);
    });

    test('対戦が削除されて手動の番号が新しい末尾を超えたら，新しい末尾に合わせる', async () => {
      const { result, nextNoByDate } = await renderWithNextNo(5);
      act(() => result.current.setMatchNo(4));
      nextNoByDate[TODAY] = 2;
      emitDbChange('matches');

      await waitFor(() => expect(result.current.maxMatchNo).toBe(2));
      expect(result.current.matchNo).toBe(2);
    });

    test('取り直している間は前の番号を出したままにする', async () => {
      const { result, fetchMock } = await renderWithNextNo(3);
      const { resolvers } = deferNextNo(fetchMock);
      emitDbChange('matches');

      await waitFor(() => expect(resolvers).toHaveLength(1));
      expect(result.current.matchNo).toBe(3);
      await act(async () => resolvers[0](okRes({ matchNo: 4 })));
      expect(result.current.matchNo).toBe(4);
    });

    test('取り直しに失敗したら未取得にして保存を止め，次に取得できたら手動の番号に戻す', async () => {
      const { result, fetchMock, nextNoByDate } = await renderWithNextNo(3);
      act(() => result.current.addPair('p1', 'p2'));
      act(() => result.current.setMatchNo(2));
      delete nextNoByDate[TODAY];
      emitDbChange('matches');

      await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));
      expect(result.current.matchNo).toBeNull();
      await act(() => result.current.save());
      expect(postBodies(fetchMock)).toEqual([]);

      nextNoByDate[TODAY] = 4;
      emitDbChange('matches');
      await waitFor(() => expect(result.current.maxMatchNo).toBe(4));
      expect(result.current.matchNo).toBe(2);
    });

    // 仕様（Issue #414）: 「再試行」は，入力中のペアと選んだ途中の番号を残して番号を取り直す
    test('取得失敗から再試行すると，ペアと途中の番号を残して番号が戻り，それまでは保存できない', async () => {
      const { result, fetchMock, nextNoByDate } = await renderWithNextNo(3);
      act(() => result.current.addPair('p1', 'p2'));
      act(() => result.current.updatePair(0, 'note', 'メモ'));
      act(() => result.current.setMatchNo(2));
      delete nextNoByDate[TODAY];
      emitDbChange('matches');
      await waitFor(() => expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed));

      // 1 回目の再試行はまた失敗する
      const calls = nextNoCalls().length;
      act(() => result.current.retryMatchNo());
      expect(result.current.matchNoRetrying).toBe(true);
      await waitFor(() => expect(result.current.matchNoRetrying).toBe(false));
      expect(nextNoCalls()).toHaveLength(calls + 1);
      expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed);

      // 2 回目の取り直し中もエラーは残り，保存できない
      const { resolvers } = deferNextNo(fetchMock);
      act(() => result.current.retryMatchNo());
      await waitFor(() => expect(resolvers).toHaveLength(1));
      expect(result.current.matchNoRetrying).toBe(true);
      expect(result.current.matchNoError).toBe(MATCH_NO_MESSAGES.fetchFailed);
      expect(result.current.matchNo).toBeNull();
      await act(async () => {
        expect(await result.current.save()).toBe(false);
      });
      expect(postBodies(fetchMock)).toEqual([]);

      await act(async () => resolvers[0](okRes({ matchNo: 4 })));
      expect(result.current.matchNoRetrying).toBe(false);
      expect(result.current.matchNoError).toBeNull();
      expect(result.current.matchNo).toBe(2);
      expect(result.current.maxMatchNo).toBe(4);
      await act(async () => {
        expect(await result.current.save()).toBe(true);
      });
      expect(postBodies(fetchMock)).toEqual([
        expect.objectContaining({
          matchNo: 2,
          pairs: [expect.objectContaining({ player1Id: 'p1', player2Id: 'p2', note: 'メモ' })],
        }),
      ]);
    });
  });
});
