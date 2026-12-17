import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { usePlayers } from './use-players';

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは送るクエリの検証が目的のため、
// グローバル fetch へ引数をそのまま透過するモックにする（ヘッダ付与は src/lib/api/client.test.ts で検証する）
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) => (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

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
