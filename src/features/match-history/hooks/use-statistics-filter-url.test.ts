import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { ActiveFilter } from '@/constants/player';

import { STATISTICS_FILTER_QUERY } from '../utils/statistics-filter-query';
import type { StatisticsFilter } from '../utils/types';
import { useStatisticsFilterUrl } from './use-statistics-filter-url';

// 実物と同じく，クエリが変わったときだけ別のオブジェクトを返す．反映の遅れは staleSearch で再現する
const nav = vi.hoisted(() => ({ staleSearch: null as string | null, cache: { search: '', params: new URLSearchParams() } }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => {
    const search = nav.staleSearch ?? window.location.search;
    if (nav.cache.search !== search) nav.cache = { search, params: new URLSearchParams(search) };
    return nav.cache.params;
  },
}));

const PATH = '/o/org/statistics';
const DECEMBER: StatisticsFilter = { dateFrom: '2026-12-01', dateTo: '2026-12-31' };

function setup(search: string) {
  window.history.replaceState(null, '', `${PATH}${search}`);
  return renderHook(() => {
    const [initial] = useState(() => STATISTICS_FILTER_QUERY.parse(new URLSearchParams(search)));
    const [filter, setFilter] = useState<StatisticsFilter>({ dateFrom: initial.dateFrom, dateTo: initial.dateTo });
    const [activeFilter, setActiveFilter] = useState<ActiveFilter>(initial.activeFilter);
    return { filter, activeFilter, ...useStatisticsFilterUrl({ filter, activeFilter, setFilter, setActiveFilter }) };
  });
}

const query = () => Object.fromEntries(new URLSearchParams(window.location.search));

describe('useStatisticsFilterUrl', () => {
  beforeEach(() => {
    nav.staleSearch = null;
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  test('期間を変えても状態は残り，状態を変えても期間は残る．ほかのクエリも残し，履歴は増やさない', () => {
    const { result } = setup('?tab=x&active=all');
    const length = window.history.length;

    act(() => result.current.applyFilter(DECEMBER));
    expect(query()).toEqual({ tab: 'x', active: 'all', date_from: '2026-12-01', date_to: '2026-12-31' });
    expect(result.current).toMatchObject({ filter: DECEMBER, activeFilter: 'all' });

    act(() => result.current.applyActiveFilter('inactive'));
    expect(query()).toEqual({ tab: 'x', active: 'inactive', date_from: '2026-12-01', date_to: '2026-12-31' });
    expect(result.current).toMatchObject({ filter: DECEMBER, activeFilter: 'inactive' });

    act(() => result.current.applyActiveFilter('active'));
    expect(query()).toEqual({ tab: 'x', date_from: '2026-12-01', date_to: '2026-12-31' });
    expect(result.current.activeFilter).toBe('active');
    expect(window.location.pathname).toBe(PATH);
    expect(window.history.length).toBe(length);
  });

  test('useSearchParams の更新が遅れていても，前の条件に戻さない', () => {
    const { result } = setup('');
    nav.staleSearch = '';
    act(() => result.current.applyFilter(DECEMBER));
    act(() => result.current.applyActiveFilter('all'));
    expect(result.current).toMatchObject({ filter: DECEMBER, activeFilter: 'all' });
  });

  test('実在しない日付は，URL にも条件にも入れない', () => {
    const { result } = setup('');
    act(() => result.current.applyFilter({ dateFrom: '2026-02-30', dateTo: '2026-03-01' }));
    expect(query()).toEqual({ date_to: '2026-03-01' });
    expect(result.current.filter).toEqual({ dateFrom: '', dateTo: '2026-03-01' });
  });

  test('画面を開いたまま URL だけが変わったら，期間と状態を合わせる', () => {
    const { result, rerender } = setup('?date_from=2026-12-01&date_to=2026-12-31&active=all');
    window.history.pushState(null, '', PATH);
    rerender();
    expect(result.current).toMatchObject({ filter: { dateFrom: '', dateTo: '' }, activeFilter: 'active' });

    window.history.pushState(null, '', `${PATH}?active=inactive`);
    rerender();
    expect(result.current.activeFilter).toBe('inactive');
  });
});
