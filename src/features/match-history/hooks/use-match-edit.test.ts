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
