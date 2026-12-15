import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useMatchEdit } from './use-match-edit';

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは HTTP 呼び出し内容の
// 検証が目的のため、グローバル fetch へ引数をそのまま透過するモックにする
// （x-org-id 付与自体は src/lib/api/client.test.ts で検証する）。
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

const DATE = '2026-04-01';
const MATCH_NO = '1';

type Player = { id: string; name: string; name_kana: string; rank: string; deleted_at: string | null };
type MatchRow = {
  id: string;
  match_no: number;
  player1_id: string;
  player2_id: string;
  player1_rank: string;
  player2_rank: string;
  winner_id: string | null;
  card_diff: number | null;
  note: string;
};
type Rest = { player_id: string; date: string; match_no: number };

function player(id: string, name: string, deleted_at: string | null = null): Player {
  return { id, name, name_kana: name, rank: 'C', deleted_at };
}

function matchRow(overrides: Partial<MatchRow> & { id: string }): MatchRow {
  return {
    match_no: 1,
    player1_id: 'p1',
    player2_id: 'p2',
    player1_rank: 'C',
    player2_rank: 'C',
    winner_id: null,
    card_diff: null,
    note: '',
    ...overrides,
  };
}

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

/**
 * マウント時の 3 つの GET（matches / players / match-rests）を仕込む。
 * その後の書き込み系呼び出しは既定で成功レスポンスにする。
 */
function setupMount(opts: { matches: MatchRow[]; players: Player[]; rests: Rest[] }) {
  const fetchMock = fetch as ReturnType<typeof vi.fn>;
  fetchMock.mockImplementation((url: string) => {
    const path = String(url);
    if (path.startsWith('/api/matches?')) return Promise.resolve(okRes(opts.matches));
    if (path.startsWith('/api/players')) return Promise.resolve(okRes(opts.players));
    if (path.startsWith('/api/match-rests')) return Promise.resolve(okRes(opts.rests));
    // matches の PUT/DELETE/POST, matches/shift, match-rests PUT/DELETE 等はすべて成功扱い
    return Promise.resolve(okRes({ success: true }));
  });
  return fetchMock;
}

/** fetch のうち match-rests への呼び出しを method 付きで抽出する */
function restCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(([url]) => String(url) === '/api/match-rests')
    .map(([, init]) => init as RequestInit | undefined);
}

describe('useMatchEdit', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function renderLoaded(opts: { matches: MatchRow[]; players: Player[]; rests: Rest[] }) {
    const fetchMock = setupMount(opts);
    const view = renderHook(() => useMatchEdit({ date: DATE, matchNo: MATCH_NO }));
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    return { ...view, fetchMock };
  }

  test('該当 (date, matchNo) の休み選手を読み込んで restPlayerId に反映する', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [{ player_id: 'p3', date: DATE, match_no: 1 }],
    });

    expect(result.current.restPlayerId).toBe('p3');
  });

  test('休みが無い試合では restPlayerId は null（他日・他 matchNo の休みは拾わない）', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [
        { player_id: 'p3', date: '2026-04-02', match_no: 1 }, // 別日
        { player_id: 'p3', date: DATE, match_no: 2 }, // 別 matchNo
      ],
    });

    expect(result.current.restPlayerId).toBeNull();
  });

  test('整合性A: 休み選手はペア追加・選手変更の候補（restSearchResults / replaceSearchResults）に出ない', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [{ player_id: 'p3', date: DATE, match_no: 1 }],
    });

    // 休み候補には現在の休み(p3)もペア中(p1,p2)も出ない
    const restIds = result.current.restSearchResults.map((p) => p.id);
    expect(restIds).not.toContain('p3');
    expect(restIds).not.toContain('p1');
    expect(restIds).not.toContain('p2');
  });

  test('整合性A: 休みを解除すると即座に候補（restSearchResults）へ復帰する', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [{ player_id: 'p3', date: DATE, match_no: 1 }],
    });

    expect(result.current.restSearchResults.map((p) => p.id)).not.toContain('p3');

    act(() => result.current.clearRest());

    expect(result.current.restPlayerId).toBeNull();
    expect(result.current.restSearchResults.map((p) => p.id)).toContain('p3');
  });

  test('変更検知: 休みのみの変更（選択）でも hasPairingChanges が true', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [],
    });

    expect(result.current.hasPairingChanges()).toBe(false);

    act(() => result.current.selectRestPlayer('p3'));

    expect(result.current.restPlayerId).toBe('p3');
    expect(result.current.hasPairingChanges()).toBe(true);
  });

  test('変更検知: 休みの解除でも hasPairingChanges が true', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [{ player_id: 'p3', date: DATE, match_no: 1 }],
    });

    expect(result.current.hasPairingChanges()).toBe(false);

    act(() => result.current.clearRest());

    expect(result.current.hasPairingChanges()).toBe(true);
  });

  test('savePairing: 休みを設定すると match-rests へ PUT が呼ばれる', async () => {
    const { result, fetchMock } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [],
    });

    act(() => result.current.selectRestPlayer('p3'));
    await act(async () => {
      await result.current.savePairing();
    });

    const puts = restCalls(fetchMock).filter((init) => init?.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(JSON.parse(puts[0]!.body as string)).toEqual({
      date: DATE,
      matchNo: 1,
      playerId: 'p3',
    });
  });

  test('savePairing: 休みを解除すると match-rests へ DELETE が呼ばれる', async () => {
    const { result, fetchMock } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [{ player_id: 'p3', date: DATE, match_no: 1 }],
    });

    act(() => result.current.clearRest());
    await act(async () => {
      await result.current.savePairing();
    });

    const deletes = restCalls(fetchMock).filter((init) => init?.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(JSON.parse(deletes[0]!.body as string)).toEqual({ date: DATE, matchNo: 1 });
  });

  test('savePairing: 休みが変わっていなければ match-rests への書き込みは呼ばれない', async () => {
    const { result, fetchMock } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [{ player_id: 'p3', date: DATE, match_no: 1 }],
    });

    // ペアだけ入れ替えて休みは触らない
    act(() => {
      result.current.selectPairingPlayer('m1', 'player1');
    });
    act(() => {
      result.current.selectPairingPlayer('m1', 'player2');
    });

    await act(async () => {
      await result.current.savePairing();
    });

    const writes = restCalls(fetchMock).filter(
      (init) => init?.method === 'PUT' || init?.method === 'DELETE',
    );
    expect(writes).toHaveLength(0);
  });

  test('整合性B: 1ペアだけの削除では休みの DELETE は呼ばれない', async () => {
    const { result, fetchMock } = await renderLoaded({
      matches: [
        matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' }),
        matchRow({ id: 'm2', player1_id: 'p3', player2_id: 'p4' }),
      ],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ'), player('p4', 'エダ'), player('p5', 'オカ')],
      rests: [{ player_id: 'p5', date: DATE, match_no: 1 }],
    });

    act(() => result.current.deletePair('m1'));
    await act(async () => {
      await result.current.savePairing();
    });

    // 試合は m2 が残るため休みは維持され、DELETE は呼ばれない
    const deletes = restCalls(fetchMock).filter((init) => init?.method === 'DELETE');
    expect(deletes).toHaveLength(0);
  });

  test('整合性B: 全ペア削除で試合が空になると休みの DELETE が呼ばれる', async () => {
    const { result, fetchMock } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
      rests: [{ player_id: 'p3', date: DATE, match_no: 1 }],
    });

    act(() => result.current.deletePair('m1'));
    await act(async () => {
      await result.current.savePairing();
    });

    const deletes = restCalls(fetchMock).filter((init) => init?.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(JSON.parse(deletes[0]!.body as string)).toEqual({ date: DATE, matchNo: 1 });
  });

  test('整合性B: deleteMatch で試合を丸ごと削除すると休みの DELETE が呼ばれる', async () => {
    const { result, fetchMock } = await renderLoaded({
      matches: [
        matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' }),
        matchRow({ id: 'm2', player1_id: 'p3', player2_id: 'p4' }),
      ],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ'), player('p4', 'エダ'), player('p5', 'オカ')],
      rests: [{ player_id: 'p5', date: DATE, match_no: 1 }],
    });

    await act(async () => {
      await result.current.deleteMatch();
    });

    const deletes = restCalls(fetchMock).filter((init) => init?.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(JSON.parse(deletes[0]!.body as string)).toEqual({ date: DATE, matchNo: 1 });
  });

  // 仕様（SPEC_01「データ取得・更新の設計方針」）:
  // マウント時の初回取得は effect 内で同期的に setState せずマイクロタスクへ逃がす。
  // 遅延しても初回取得・保存後の再取得が確実に走ることを検証する。
  describe('取得タイミング', () => {
    /** 該当日の対戦一覧 GET（再取得の検出に使う） */
    function matchesGetCalls(fetchMock: ReturnType<typeof vi.fn>) {
      return fetchMock.mock.calls.filter(
        ([url, init]) =>
          String(url).startsWith('/api/matches?') &&
          (init as RequestInit | undefined)?.method === undefined,
      );
    }

    test('マウント時に対戦・選手・休みを 1 回ずつ取得する', async () => {
      const { fetchMock } = await renderLoaded({
        matches: [matchRow({ id: 'm1' })],
        players: [player('p1', 'アカ'), player('p2', 'イト')],
        rests: [],
      });

      expect(matchesGetCalls(fetchMock)).toHaveLength(1);
      expect(
        fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/players')),
      ).toHaveLength(1);
      expect(
        fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/match-rests?')),
      ).toHaveLength(1);
    });

    test('savePairing の後に対戦一覧を再取得する', async () => {
      const { result, fetchMock } = await renderLoaded({
        matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
        players: [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')],
        rests: [],
      });
      expect(matchesGetCalls(fetchMock)).toHaveLength(1);

      act(() => result.current.selectRestPlayer('p3'));
      await act(async () => {
        await result.current.savePairing();
      });

      await waitFor(() => expect(matchesGetCalls(fetchMock)).toHaveLength(2));
      expect(result.current.loading).toBe(false);
    });
  });
});

// 仕様（SPEC_01「対戦履歴閲覧」/ Issue #173）:
// 編集ページは削除済みを含めた選手一覧（include_deleted=1）で選手名を解決する．
// ペア追加・選手変更・休みの候補には削除済みの選手を出さない
describe('useMatchEdit: 削除済みの選手（Issue #173）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function renderLoaded(opts: { matches: MatchRow[]; players: Player[]; rests: Rest[] }) {
    const fetchMock = setupMount(opts);
    const view = renderHook(() => useMatchEdit({ date: DATE, matchNo: MATCH_NO }));
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    return { ...view, fetchMock };
  }

  const DELETED_AT = '2026-03-01T00:00:00Z';

  test('選手一覧は include_deleted=1 を付けて取得する', async () => {
    const { fetchMock } = await renderLoaded({
      matches: [matchRow({ id: 'm1' })],
      players: [player('p1', 'アカ'), player('p2', 'イト')],
      rests: [],
    });

    const playerUrls = fetchMock.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith('/api/players'));
    expect(playerUrls).toHaveLength(1);
    const params = new URL(playerUrls[0], 'http://localhost').searchParams;
    expect(params.get('include_deleted')).toBe('1');
  });

  test('ペアにいる削除済みの選手の名前を解決でき，削除済みと判定される', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'pd' })],
      players: [player('p1', 'アカ'), player('pd', 'ケシ', DELETED_AT)],
      rests: [],
    });

    expect(result.current.playerName('pd')).toBe('ケシ');
    expect(result.current.playerName('pd')).not.toBe('不明');
    expect(result.current.isDeletedPlayer('pd')).toBe(true);
    expect(result.current.isDeletedPlayer('p1')).toBe(false);
    expect(result.current.matches[0].player2?.name).toBe('ケシ');
  });

  test('休みの削除済みの選手もそのまま休みとして読み込み，名前を解決できる', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('pd', 'ケシ', DELETED_AT)],
      rests: [{ player_id: 'pd', date: DATE, match_no: 1 }],
    });

    expect(result.current.restPlayerId).toBe('pd');
    expect(result.current.playerName('pd')).toBe('ケシ');
    expect(result.current.isDeletedPlayer('pd')).toBe(true);
  });

  test('ペア追加の候補に削除済みの選手を出さない', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [
        player('p1', 'アカ'),
        player('p2', 'イト'),
        player('p3', 'ウノ'),
        player('pd', 'ケシ', DELETED_AT),
      ],
      rests: [],
    });

    act(() => result.current.startAddingPair());
    const ids = result.current.addPairSearchResults.map((p) => p.id);
    expect(ids).toContain('p3');
    expect(ids).not.toContain('pd');

    act(() => result.current.setAddPairSearch('ケシ'));
    expect(result.current.addPairSearchResults.map((p) => p.id)).not.toContain('pd');
  });

  test('選手変更の候補に削除済みの選手を出さない', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [
        player('p1', 'アカ'),
        player('p2', 'イト'),
        player('p3', 'ウノ'),
        player('pd', 'ケシ', DELETED_AT),
      ],
      rests: [],
    });

    act(() => result.current.startReplacePlayer('m1'));
    act(() => result.current.selectReplacePosition('m1', 'player1'));
    const ids = result.current.replaceSearchResults.map((p) => p.id);
    expect(ids).toContain('p3');
    expect(ids).not.toContain('pd');

    act(() => result.current.setReplaceSearch('ケシ'));
    expect(result.current.replaceSearchResults.map((p) => p.id)).not.toContain('pd');
  });

  test('休みの候補に削除済みの選手を出さない', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [
        player('p1', 'アカ'),
        player('p2', 'イト'),
        player('p3', 'ウノ'),
        player('pd', 'ケシ', DELETED_AT),
      ],
      rests: [],
    });

    act(() => result.current.startEditingRest());
    const ids = result.current.restSearchResults.map((p) => p.id);
    expect(ids).toContain('p3');
    expect(ids).not.toContain('pd');

    act(() => result.current.setRestSearch('ケシ'));
    expect(result.current.restSearchResults.map((p) => p.id)).not.toContain('pd');
  });

  test('休みの削除済みの選手を解除しても，休みの候補には戻らない', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: [player('p1', 'アカ'), player('p2', 'イト'), player('pd', 'ケシ', DELETED_AT)],
      rests: [{ player_id: 'pd', date: DATE, match_no: 1 }],
    });

    act(() => result.current.clearRest());

    expect(result.current.restSearchResults.map((p) => p.id)).not.toContain('pd');
  });

  test('ペアの削除済みの選手は保存時にそのまま残せる（候補に出ないだけで既存の対戦から外れない）', async () => {
    const { result } = await renderLoaded({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'pd' })],
      players: [player('p1', 'アカ'), player('pd', 'ケシ', DELETED_AT)],
      rests: [],
    });

    expect(result.current.pairingEdits.get('m1')).toEqual({ player1Id: 'p1', player2Id: 'pd' });
    expect(result.current.hasPairingChanges()).toBe(false);
  });
});

// 仕様（SPEC_01「フォーム送信の二重送信防止」/ Issue #95）:
// 連打で保存・削除が複数回呼ばれても API は 1 回だけ。失敗時（res.ok が false・通信エラー・
// 入力エラー）は送信中を解除して再送信できる状態に戻す。成功して遷移する経路では解除しない
describe('useMatchEdit: 二重送信の防止', () => {
  const PLAYERS = [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')];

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

  function ngRes(error = '失敗しました') {
    return { ok: false, json: async () => ({ error }) } as Response;
  }

  /** /api/matches/m1 への指定メソッドの呼び出し */
  function m1Calls(fetchMock: ReturnType<typeof vi.fn>, method: string) {
    return fetchMock.mock.calls.filter(
      ([url, init]) => String(url) === '/api/matches/m1' && (init as RequestInit | undefined)?.method === method,
    );
  }

  /** /api/matches/m1 への指定メソッドの応答だけを差し替える */
  function overrideM1(fetchMock: ReturnType<typeof vi.fn>, method: string, respond: () => Promise<Response>) {
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (String(url) === '/api/matches/m1' && init?.method === method) return respond();
      return base(url, init);
    });
  }

  async function renderLoaded() {
    const fetchMock = setupMount({
      matches: [matchRow({ id: 'm1', player1_id: 'p1', player2_id: 'p2' })],
      players: PLAYERS,
      rests: [],
    });
    const view = renderHook(() => useMatchEdit({ date: DATE, matchNo: MATCH_NO }));
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    return { ...view, fetchMock };
  }

  describe('saveResults', () => {
    test('同一ティックで 2 回呼んでも PUT は 1 回だけで，2 回目は false を返す', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.updateEdit('m1', 'winnerId', 'p1'));
      const pending = deferred<Response>();
      overrideM1(fetchMock, 'PUT', () => pending.promise);

      let first!: Promise<boolean>;
      let second!: Promise<boolean>;
      act(() => {
        first = result.current.saveResults();
        second = result.current.saveResults();
      });

      expect(await second).toBe(false);
      expect(m1Calls(fetchMock, 'PUT')).toHaveLength(1);

      await act(async () => {
        pending.resolve(okRes({ success: true }));
        expect(await first).toBe(true);
      });
      expect(m1Calls(fetchMock, 'PUT')).toHaveLength(1);
    });

    test('オプション未指定なら成功後に送信中が解除される（画面に留まって続けて編集できる）', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.updateEdit('m1', 'winnerId', 'p1'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.saveResults();
      });

      expect(ok).toBe(true);
      expect(result.current.saving).toBe(false);
      expect(result.current.saved).toBe(true);

      act(() => result.current.updateEdit('m1', 'cardDiff', '3'));
      await act(async () => {
        ok = await result.current.saveResults();
      });
      expect(ok).toBe(true);
      expect(m1Calls(fetchMock, 'PUT')).toHaveLength(2);
    });

    test('keepSavingOnSuccess: true なら成功後も送信中のまま（遷移完了まで再送信できない）', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.updateEdit('m1', 'winnerId', 'p1'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.saveResults({ keepSavingOnSuccess: true });
      });

      expect(ok).toBe(true);
      expect(result.current.saving).toBe(true);

      let again: boolean | undefined;
      await act(async () => {
        again = await result.current.saveResults();
      });
      expect(again).toBe(false);
      expect(m1Calls(fetchMock, 'PUT')).toHaveLength(1);
    });

    test('PUT が失敗（res.ok が false）すると keepSavingOnSuccess: true でも解除され，再送信できる', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.updateEdit('m1', 'winnerId', 'p1'));
      overrideM1(fetchMock, 'PUT', () => Promise.resolve(ngRes('更新できません')));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.saveResults({ keepSavingOnSuccess: true });
      });
      expect(ok).toBe(false);
      expect(result.current.saving).toBe(false);
      expect(result.current.error).toBe('更新できません');

      overrideM1(fetchMock, 'PUT', () => Promise.resolve(okRes({ success: true })));
      await act(async () => {
        ok = await result.current.saveResults();
      });
      expect(ok).toBe(true);
      expect(m1Calls(fetchMock, 'PUT')).toHaveLength(2);
    });

    test('通信エラー（fetch が reject）でも解除され，false を返す', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.updateEdit('m1', 'winnerId', 'p1'));
      overrideM1(fetchMock, 'PUT', () => Promise.reject(new Error('network down')));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.saveResults({ keepSavingOnSuccess: true });
      });
      expect(ok).toBe(false);
      expect(result.current.saving).toBe(false);
      expect(result.current.error).toBe('network down');
    });

    test('枚数差の入力エラーでは API を呼ばずに解除され，修正後に再送信できる', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.updateEdit('m1', 'cardDiff', '99'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.saveResults({ keepSavingOnSuccess: true });
      });
      expect(ok).toBe(false);
      expect(result.current.saving).toBe(false);
      expect(result.current.error).toMatch(/枚数差は0〜\d+の整数で入力してください/);
      expect(m1Calls(fetchMock, 'PUT')).toHaveLength(0);

      act(() => result.current.updateEdit('m1', 'cardDiff', '5'));
      await act(async () => {
        ok = await result.current.saveResults();
      });
      expect(ok).toBe(true);
      expect(m1Calls(fetchMock, 'PUT')).toHaveLength(1);
    });
  });

  describe('savePairing', () => {
    test('同一ティックで 2 回呼んでも DELETE は 1 回だけで，2 回目は false を返す', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.deletePair('m1'));
      const pending = deferred<Response>();
      overrideM1(fetchMock, 'DELETE', () => pending.promise);

      let first!: Promise<boolean>;
      let second!: Promise<boolean>;
      act(() => {
        first = result.current.savePairing();
        second = result.current.savePairing();
      });

      expect(await second).toBe(false);
      expect(m1Calls(fetchMock, 'DELETE')).toHaveLength(1);

      await act(async () => {
        pending.resolve(okRes({ success: true }));
        expect(await first).toBe(true);
      });
      expect(m1Calls(fetchMock, 'DELETE')).toHaveLength(1);
    });

    test('オプション未指定なら成功後に送信中が解除される', async () => {
      const { result } = await renderLoaded();
      act(() => result.current.selectRestPlayer('p3'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.savePairing();
      });

      expect(ok).toBe(true);
      expect(result.current.saving).toBe(false);
    });

    test('keepSavingOnSuccess: true なら成功後も送信中のまま', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.deletePair('m1'));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.savePairing({ keepSavingOnSuccess: true });
      });

      expect(ok).toBe(true);
      expect(result.current.saving).toBe(true);

      let again: boolean | undefined;
      await act(async () => {
        again = await result.current.savePairing();
      });
      expect(again).toBe(false);
      expect(m1Calls(fetchMock, 'DELETE')).toHaveLength(1);
    });

    test('API が失敗すると keepSavingOnSuccess: true でも解除され，再送信できる', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.deletePair('m1'));
      overrideM1(fetchMock, 'DELETE', () => Promise.resolve(ngRes('削除できません')));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.savePairing({ keepSavingOnSuccess: true });
      });
      expect(ok).toBe(false);
      expect(result.current.saving).toBe(false);
      expect(result.current.error).toBe('削除できません');

      overrideM1(fetchMock, 'DELETE', () => Promise.resolve(okRes({ success: true })));
      await act(async () => {
        ok = await result.current.savePairing();
      });
      expect(ok).toBe(true);
      expect(m1Calls(fetchMock, 'DELETE')).toHaveLength(2);
    });

    test('通信エラー（fetch が reject）でも解除され，false を返す', async () => {
      const { result, fetchMock } = await renderLoaded();
      act(() => result.current.deletePair('m1'));
      overrideM1(fetchMock, 'DELETE', () => Promise.reject(new Error('network down')));

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.savePairing();
      });
      expect(ok).toBe(false);
      expect(result.current.saving).toBe(false);
      expect(result.current.error).toBe('network down');
    });
  });

  describe('deleteMatch', () => {
    test('同一ティックで 2 回呼んでも DELETE は 1 回だけで，2 回目は false を返す', async () => {
      const { result, fetchMock } = await renderLoaded();
      const pending = deferred<Response>();
      overrideM1(fetchMock, 'DELETE', () => pending.promise);

      let first!: Promise<boolean>;
      let second!: Promise<boolean>;
      act(() => {
        first = result.current.deleteMatch();
        second = result.current.deleteMatch();
      });

      expect(await second).toBe(false);

      await act(async () => {
        pending.resolve(okRes({ success: true }));
        expect(await first).toBe(true);
      });
      expect(m1Calls(fetchMock, 'DELETE')).toHaveLength(1);
    });

    test('成功すると true を返し，送信中のまま（遷移完了まで再実行できない）', async () => {
      const { result } = await renderLoaded();

      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.deleteMatch();
      });

      expect(ok).toBe(true);
      expect(result.current.saving).toBe(true);
    });

    test('失敗すると例外を投げずに false を返し，送信中が解除される', async () => {
      const { result, fetchMock } = await renderLoaded();
      overrideM1(fetchMock, 'DELETE', () => Promise.resolve(ngRes('削除できません')));

      await act(async () => {
        await expect(result.current.deleteMatch()).resolves.toBe(false);
      });

      expect(result.current.saving).toBe(false);
      expect(result.current.error).toBe('削除できません');
    });

    test('通信エラーでも例外を投げずに false を返し，再実行できる', async () => {
      const { result, fetchMock } = await renderLoaded();
      overrideM1(fetchMock, 'DELETE', () => Promise.reject(new Error('network down')));

      await act(async () => {
        await expect(result.current.deleteMatch()).resolves.toBe(false);
      });
      expect(result.current.saving).toBe(false);

      overrideM1(fetchMock, 'DELETE', () => Promise.resolve(okRes({ success: true })));
      let ok: boolean | undefined;
      await act(async () => {
        ok = await result.current.deleteMatch();
      });
      expect(ok).toBe(true);
      expect(m1Calls(fetchMock, 'DELETE')).toHaveLength(2);
    });
  });
});

// 仕様（Issue #151）: 編集画面を開いてすぐ入力・勝者選択をしても値が消えず，保存すると入力どおりに保存される。
// StrictMode の二重実行やパラメータ変更で破棄された（effect のクリーンアップ後に返った）取得の応答は
// state に反映しない。保存後の再取得は従来どおり保存済みの値で初期化する
describe('useMatchEdit: 破棄された取得の応答を反映しない', () => {
  type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
  function deferred<T>(): Deferred<T> {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  function failRes(data: unknown = { error: 'NG' }) {
    return { ok: false, json: async () => data } as Response;
  }

  const players = [player('p1', 'アカ'), player('p2', 'イト'), player('p3', 'ウノ')];
  const rows = [
    matchRow({ id: 'm1', match_no: 1, player1_id: 'p1', player2_id: 'p2' }),
    matchRow({ id: 'm2', match_no: 2, player1_id: 'p1', player2_id: 'p3' }),
  ];

  /**
   * 対戦一覧 GET を呼び出し順に保留する fetch モック。
   * 選手・休みの GET は即座に成功し，書き込み系は成功扱いにする
   */
  function setupDeferredMatches() {
    const pending: Deferred<Response>[] = [];
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.startsWith('/api/matches?') && init?.method === undefined) {
        const d = deferred<Response>();
        pending.push(d);
        return d.promise;
      }
      if (path.startsWith('/api/players')) return Promise.resolve(okRes(players));
      if (path.startsWith('/api/match-rests')) return Promise.resolve(okRes([]));
      return Promise.resolve(okRes({ success: true }));
    });
    return { fetchMock, pending };
  }

  /** 保留中の応答を返した後，フックの非同期処理を流し切る */
  async function flush() {
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('StrictMode で表示直後に入力した勝者・枚数差が，遅れて返った古い応答で消えず，入力どおりに保存される', async () => {
    const { fetchMock, pending } = setupDeferredMatches();
    const { result } = renderHook(() => useMatchEdit({ date: DATE, matchNo: MATCH_NO }), {
      reactStrictMode: true,
    });

    await waitFor(() => expect(pending.length).toBeGreaterThan(0));
    await flush();
    const calls = [...pending];

    // 最後（有効な effect）の取得から先に返す
    act(() => calls[calls.length - 1].resolve(okRes(rows)));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.edits.get('m1')).toEqual({ winnerId: null, cardDiff: '', note: '' });

    // 表示直後にユーザーが入力する
    act(() => result.current.updateEdit('m1', 'winnerId', 'p1'));
    act(() => result.current.updateEdit('m1', 'cardDiff', '3'));

    // 破棄された取得の応答が後から返っても入力は上書きされない
    for (const d of calls.slice(0, -1)) d.resolve(okRes(rows));
    await flush();
    expect(result.current.edits.get('m1')).toEqual({ winnerId: 'p1', cardDiff: '3', note: '' });
    expect(result.current.hasResultChanges()).toBe(true);

    await act(async () => {
      expect(await result.current.saveResults()).toBe(true);
    });
    const put = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === '/api/matches/m1' && (init as RequestInit)?.method === 'PUT',
    );
    expect(put).toBeDefined();
    expect(JSON.parse((put![1] as RequestInit).body as string)).toEqual({
      winner_id: 'p1',
      card_diff: 3,
      note: '',
    });
  });

  test('パラメータ変更で破棄された取得の応答が後から返っても，新しい試合の表示と入力を上書きしない', async () => {
    const { pending } = setupDeferredMatches();
    const { result, rerender } = renderHook(
      ({ matchNo }) => useMatchEdit({ date: DATE, matchNo }),
      { initialProps: { matchNo: '1' } },
    );
    await waitFor(() => expect(pending).toHaveLength(1));

    rerender({ matchNo: '2' });
    await waitFor(() => expect(pending).toHaveLength(2));

    act(() => pending[1].resolve(okRes(rows)));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.matches.map((m) => m.id)).toEqual(['m2']);

    act(() => result.current.updateEdit('m2', 'cardDiff', '7'));

    // 破棄された（第1試合向けの）応答が遅れて返る
    act(() => pending[0].resolve(okRes(rows)));
    await flush();

    expect(result.current.matches.map((m) => m.id)).toEqual(['m2']);
    expect(result.current.edits.has('m1')).toBe(false);
    expect(result.current.edits.get('m2')?.cardDiff).toBe('7');
  });

  test('JSON の読み込み中に破棄された応答は，読み込み完了後も反映しない', async () => {
    const { pending } = setupDeferredMatches();
    const { result, rerender } = renderHook(
      ({ matchNo }) => useMatchEdit({ date: DATE, matchNo }),
      { initialProps: { matchNo: '1' } },
    );
    await waitFor(() => expect(pending).toHaveLength(1));

    // 1 回目の応答はヘッダまで返り，本文（JSON）の読み込みが保留される
    const body = deferred<MatchRow[]>();
    act(() => pending[0].resolve({ ok: true, json: () => body.promise } as Response));
    await flush();

    rerender({ matchNo: '2' });
    await waitFor(() => expect(pending).toHaveLength(2));
    act(() => pending[1].resolve(okRes(rows)));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.updateEdit('m2', 'winnerId', 'p3'));

    act(() => body.resolve(rows));
    await flush();

    expect(result.current.matches.map((m) => m.id)).toEqual(['m2']);
    expect(result.current.edits.get('m2')?.winnerId).toBe('p3');
  });

  test('破棄された取得が失敗しても error・loading を変えない', async () => {
    const { pending } = setupDeferredMatches();
    const { result, rerender } = renderHook(
      ({ matchNo }) => useMatchEdit({ date: DATE, matchNo }),
      { initialProps: { matchNo: '1' } },
    );
    await waitFor(() => expect(pending).toHaveLength(1));
    rerender({ matchNo: '2' });
    await waitFor(() => expect(pending).toHaveLength(2));

    // 破棄された取得が先に失敗で返る: 有効な取得はまだ読み込み中のまま
    act(() => pending[0].resolve(failRes()));
    await flush();
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(true);

    act(() => pending[1].resolve(okRes(rows)));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.matches.map((m) => m.id)).toEqual(['m2']);
  });

  test('破棄された取得が通信エラーで reject しても error・loading を変えない', async () => {
    const pending: { reject: (e: unknown) => void }[] = [];
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    let count = 0;
    fetchMock.mockImplementation((url: string) => {
      const path = String(url);
      if (path.startsWith('/api/matches?')) {
        count++;
        if (count === 1) {
          return new Promise<Response>((_, reject) => pending.push({ reject }));
        }
        return Promise.resolve(okRes(rows));
      }
      if (path.startsWith('/api/players')) return Promise.resolve(okRes(players));
      return Promise.resolve(okRes([]));
    });
    const { result, rerender } = renderHook(
      ({ matchNo }) => useMatchEdit({ date: DATE, matchNo }),
      { initialProps: { matchNo: '1' } },
    );
    await waitFor(() => expect(pending).toHaveLength(1));
    rerender({ matchNo: '2' });
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => pending[0].reject(new Error('network')));
    await flush();
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.matches.map((m) => m.id)).toEqual(['m2']);
  });

  test('破棄されていない取得の失敗はこれまでどおり error に反映し，loading を解除する', async () => {
    const { pending } = setupDeferredMatches();
    const { result } = renderHook(() => useMatchEdit({ date: DATE, matchNo: MATCH_NO }));
    await waitFor(() => expect(pending).toHaveLength(1));

    act(() => pending[0].resolve(failRes()));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('対戦データの取得に失敗しました');
  });

  test('savePairing 成功後の再取得では，編集中の値を保存済みの値で初期化する', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    let matchesGetCount = 0;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.startsWith('/api/matches?') && init?.method === undefined) {
        matchesGetCount++;
        // 2 回目以降（保存後の再取得）はサーバー側で記録済みの結果を返す
        return Promise.resolve(
          okRes(
            matchesGetCount === 1
              ? rows
              : [{ ...rows[0], winner_id: 'p2', card_diff: 4, note: 'サーバー' }, rows[1]],
          ),
        );
      }
      if (path.startsWith('/api/players')) return Promise.resolve(okRes(players));
      if (path.startsWith('/api/match-rests')) return Promise.resolve(okRes([]));
      return Promise.resolve(okRes({ success: true }));
    });
    const { result } = renderHook(() => useMatchEdit({ date: DATE, matchNo: MATCH_NO }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.updateEdit('m1', 'cardDiff', '9'));
    act(() => result.current.selectRestPlayer('p3'));
    await act(async () => {
      expect(await result.current.savePairing()).toBe(true);
    });

    await waitFor(() => expect(matchesGetCount).toBe(2));
    await waitFor(() =>
      expect(result.current.edits.get('m1')).toEqual({ winnerId: 'p2', cardDiff: '4', note: 'サーバー' }),
    );
    expect(result.current.hasResultChanges()).toBe(false);
    expect(result.current.loading).toBe(false);
  });

  test('休みの JSON が壊れていた場合は何も反映せずエラーを表示する', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => {
      const path = String(url);
      if (path.startsWith('/api/matches?')) return Promise.resolve(okRes(rows));
      if (path.startsWith('/api/players')) return Promise.resolve(okRes(players));
      if (path.startsWith('/api/match-rests')) {
        return Promise.resolve({
          ok: true,
          json: async () => {
            throw new SyntaxError('Unexpected token');
          },
        } as unknown as Response);
      }
      return Promise.resolve(okRes({ success: true }));
    });
    const { result } = renderHook(() => useMatchEdit({ date: DATE, matchNo: MATCH_NO }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).not.toBeNull();
    expect(result.current.matches).toEqual([]);
    expect(result.current.edits.size).toBe(0);
  });
});
