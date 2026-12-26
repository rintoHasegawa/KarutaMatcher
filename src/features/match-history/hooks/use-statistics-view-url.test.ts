import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { STATISTICS_VIEW_QUERY } from '../utils/statistics-view-query';
import { useStatisticsViewUrl } from './use-statistics-view-url';

// 実物と同じく，クエリが変わったときだけ別のオブジェクトを返す
const nav = vi.hoisted(() => ({ cache: { search: '', params: new URLSearchParams() } }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => {
    const { search } = window.location;
    if (nav.cache.search !== search) nav.cache = { search, params: new URLSearchParams(search) };
    return nav.cache.params;
  },
}));

const PATH = '/o/org/statistics';

function setup(search: string) {
  window.history.replaceState(null, '', `${PATH}${search}`);
  return renderHook(() => useStatisticsViewUrl(STATISTICS_VIEW_QUERY.parse(new URLSearchParams(search))));
}

describe('useStatisticsViewUrl', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  test('対戦表は view=cross で残し，成績に戻すと消す．ほかの条件は残し，履歴は増やさない', () => {
    const { result } = setup('?date_from=2026-12-01&active=all');
    const length = window.history.length;
    expect(result.current.viewMode).toBe('players');

    act(() => result.current.applyViewMode('cross'));
    expect(result.current.viewMode).toBe('cross');
    expect(window.location.search).toBe('?date_from=2026-12-01&active=all&view=cross');

    act(() => result.current.applyViewMode('players'));
    expect(result.current.viewMode).toBe('players');
    expect(window.location.search).toBe('?date_from=2026-12-01&active=all');
    expect(window.location.pathname).toBe(PATH);
    expect(window.history.length).toBe(length);
  });

  test('画面を開いたまま URL だけが変わったら，表示を合わせる', () => {
    const { result, rerender } = setup('?view=cross');
    expect(result.current.viewMode).toBe('cross');
    window.history.pushState(null, '', PATH);
    rerender();
    expect(result.current.viewMode).toBe('players');
  });
});
