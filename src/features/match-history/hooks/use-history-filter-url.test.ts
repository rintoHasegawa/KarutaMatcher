import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { EMPTY_HISTORY_FILTER, parseHistoryFilter } from '../utils/history-filter-query';
import type { HistoryFilter } from '../utils/types';
import { useHistoryFilterUrl } from './use-history-filter-url';

// 実物と同じく，クエリが変わったときだけ別のオブジェクトを返す．反映の遅れは staleSearch で再現する
const nav = vi.hoisted(() => ({ staleSearch: null as string | null, cache: { search: '', params: new URLSearchParams() } }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => {
    const search = nav.staleSearch ?? window.location.search;
    if (nav.cache.search !== search) nav.cache = { search, params: new URLSearchParams(search) };
    return nav.cache.params;
  },
}));

const PATH = '/o/org/history';
const DECEMBER: HistoryFilter = { dateFrom: '2026-12-01', dateTo: '2026-12-31', playerName: '' };

function setup(search: string) {
  window.history.replaceState(null, '', `${PATH}${search}`);
  const applied: HistoryFilter[] = [];
  const view = renderHook(() => {
    const [filter, setFilterState] = useState(() => parseHistoryFilter(new URLSearchParams(search)));
    const [setFilter] = useState(() => (next: HistoryFilter) => {
      applied.push(next);
      setFilterState(next);
    });
    return { filter, apply: useHistoryFilterUrl(filter, setFilter) };
  });
  return { ...view, applied };
}

describe('useHistoryFilterUrl', () => {
  beforeEach(() => {
    nav.staleSearch = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  test('URL と条件が同じなら，開いたときに条件を変えない', () => {
    const { applied } = setup('?date_from=2026-12-01&date_to=2026-12-31');
    expect(applied).toEqual([]);
  });

  test('条件を変えると URL に残し，ほかのクエリは残す．「戻る」の履歴は増やさない', () => {
    const { result, applied } = setup('?tab=x&player=a');
    const length = window.history.length;

    act(() => result.current.apply(DECEMBER));

    expect(window.location.pathname).toBe(PATH);
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
      tab: 'x',
      date_from: '2026-12-01',
      date_to: '2026-12-31',
    });
    expect(window.history.length).toBe(length);
    expect(result.current.filter).toEqual(DECEMBER);
    expect(applied).toHaveLength(1);
  });

  test('useSearchParams の更新が遅れていても，前の条件に戻さない', () => {
    const { result } = setup('');
    nav.staleSearch = '';

    act(() => result.current.apply(DECEMBER));
    act(() => result.current.apply({ ...DECEMBER, playerName: '山田' }));

    expect(result.current.filter).toEqual({ ...DECEMBER, playerName: '山田' });
  });

  test('実在しない日付は，URL にも条件にも入れない', () => {
    const { result } = setup('');
    act(() => result.current.apply({ dateFrom: '2026-02-30', dateTo: '', playerName: '山田' }));
    expect(result.current.filter).toEqual({ dateFrom: '', dateTo: '', playerName: '山田' });
    expect(new URLSearchParams(window.location.search).has('date_from')).toBe(false);
  });

  test('画面を開いたまま URL だけが変わったら条件を合わせる', () => {
    const { result, rerender } = setup('?date_from=2026-12-01&date_to=2026-12-31');

    window.history.pushState(null, '', PATH);
    rerender();
    expect(result.current.filter).toEqual(EMPTY_HISTORY_FILTER);

    window.history.pushState(null, '', `${PATH}?player=b`);
    rerender();
    expect(result.current.filter).toEqual({ ...EMPTY_HISTORY_FILTER, playerName: 'b' });
  });

  test('未記録だけの条件を URL に残し，外すと URL からも消す', () => {
    const { result } = setup('?date_from=2026-12-01');

    act(() => result.current.apply({ ...result.current.filter, unrecordedOnly: true }));
    expect(window.location.search).toBe('?date_from=2026-12-01&unrecorded=1');
    expect(result.current.filter.unrecordedOnly).toBe(true);

    act(() => result.current.apply({ ...result.current.filter, unrecordedOnly: false }));
    expect(window.location.search).toBe('?date_from=2026-12-01');
    expect(result.current.filter.unrecordedOnly).toBeFalsy();
  });

  test('URL から unrecorded だけが外れた・戻ったときも条件を合わせる', () => {
    const { result, rerender } = setup('?unrecorded=1');
    expect(result.current.filter.unrecordedOnly).toBe(true);

    window.history.pushState(null, '', PATH);
    rerender();
    expect(result.current.filter.unrecordedOnly).toBeFalsy();

    window.history.pushState(null, '', `${PATH}?unrecorded=1`);
    rerender();
    expect(result.current.filter.unrecordedOnly).toBe(true);
  });
});
