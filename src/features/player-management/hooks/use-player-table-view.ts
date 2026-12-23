'use client';

import { useState } from 'react';

import type { SortField } from '@/constants/sort';

import { EMPTY_PLAYER_FILTERS, nextPlayerSort } from '../utils/player-table-view';
import type {
  PlayerColumnFilters,
  PlayerFilterColumn,
  PlayerFilterOption,
  PlayerSort,
  PlayerSortColumn,
} from '../utils/player-table-view';

/**
 * 選手一覧の表の並び順と列の絞り込みを持つフック．
 * 表は読み込み中に外れるため，選んだ状態が消えないよう表の外（ページ）で使う
 * @param sortOrder - かるた会の設定のソート順（後から取得できても反映される）．
 *   利用者が見出しを押すまではこの順で並べ，押した後は同順位の並びに使う
 */
export function usePlayerTableView(sortOrder: SortField[]) {
  const [selectedSort, setSelectedSort] = useState<PlayerSort | null>(null);
  const [filters, setFilters] = useState<PlayerColumnFilters>(EMPTY_PLAYER_FILTERS);

  const sort: PlayerSort = selectedSort ?? { column: sortOrder[0], direction: 'asc' };

  function toggleSort(column: PlayerSortColumn) {
    setSelectedSort(nextPlayerSort(sort, column));
  }

  function toggleFilter(column: PlayerFilterColumn, option: PlayerFilterOption) {
    setFilters((prev) => {
      const rest = prev[column].filter((selected) => selected.value !== option.value);
      const wasSelected = rest.length < prev[column].length;
      return { ...prev, [column]: wasSelected ? rest : [...rest, option] };
    });
  }

  function clearFilter(column: PlayerFilterColumn) {
    setFilters((prev) => ({ ...prev, [column]: [] }));
  }

  function clearAllFilters() {
    setFilters(EMPTY_PLAYER_FILTERS);
  }

  return { sort, sortOrder, filters, toggleSort, toggleFilter, clearFilter, clearAllFilters };
}

/** 選手一覧の表の並び順・列の絞り込みと，その操作 */
export type PlayerTableView = ReturnType<typeof usePlayerTableView>;
