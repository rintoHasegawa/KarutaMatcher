import { act, renderHook } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import type { SortField } from '@/constants/sort';

import { usePlayerTableView } from './use-player-table-view';

/** 仕様: Issue #326（選手一覧の並び順と列の絞り込みの状態） */

const RANK_A = { value: 'A', label: 'A級', order: 0 };
const RANK_B = { value: 'B', label: 'B級', order: 1 };
const REGULAR = { value: 'regular', label: '正規', order: 0 };

function renderView(sortOrder: SortField[]) {
  return renderHook((props: { sortOrder: SortField[] }) => usePlayerTableView(props.sortOrder), {
    initialProps: { sortOrder },
  });
}

describe('usePlayerTableView', () => {
  test('見出しを押すまでは，後から変わった設定の 1 番目の昇順に従う', () => {
    const { result, rerender } = renderView(['name', 'rank', 'grade']);
    expect(result.current.sort).toEqual({ column: 'name', direction: 'asc' });

    rerender({ sortOrder: ['grade', 'rank', 'name'] });
    expect(result.current.sort).toEqual({ column: 'grade', direction: 'asc' });
  });

  test('設定で昇順になっている列を最初に押すと降順になり，以後は設定が変わっても押した列を保つ', () => {
    const { result, rerender } = renderView(['rank', 'name', 'grade']);
    act(() => result.current.toggleSort('rank'));
    expect(result.current.sort).toEqual({ column: 'rank', direction: 'desc' });

    rerender({ sortOrder: ['grade', 'rank', 'name'] });
    expect(result.current.sort).toEqual({ column: 'rank', direction: 'desc' });
    // 同じ値の中の並びには新しい設定を使う
    expect(result.current.sortOrder).toEqual(['grade', 'rank', 'name']);
  });

  test('絞り込みは選ぶたびに付け外しされ，列ごと・全列で解除できる', () => {
    const { result } = renderView(['name', 'rank', 'grade']);
    act(() => result.current.toggleFilter('rank', RANK_A));
    act(() => result.current.toggleFilter('rank', RANK_B));
    act(() => result.current.toggleFilter('kind', REGULAR));
    expect(result.current.filters).toEqual({ grade: [], rank: [RANK_A, RANK_B], kind: [REGULAR] });

    // 同じ値なら，表示名が変わっていても外れる
    act(() => result.current.toggleFilter('rank', { ...RANK_A, label: '改名後' }));
    expect(result.current.filters.rank).toEqual([RANK_B]);

    act(() => result.current.clearFilter('rank'));
    expect(result.current.filters).toEqual({ grade: [], rank: [], kind: [REGULAR] });

    act(() => result.current.clearAllFilters());
    expect(result.current.filters).toEqual({ grade: [], rank: [], kind: [] });
  });
});
