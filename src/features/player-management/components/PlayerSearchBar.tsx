'use client';

import { ActiveFilterSelect } from '@/components/ui/ActiveFilterSelect';
import { KanaInput } from '@/components/ui/KanaInput';
import { SortFieldSelect } from '@/components/ui/SortFieldSelect';
import type { ActiveFilter } from '@/constants/player';
import type { SortField } from '@/constants/sort';

type PlayerSearchBarProps = {
  search: string;
  sortField: SortField;
  sortOrder?: SortField[];
  activeFilter: ActiveFilter;
  onSearchChange: (value: string) => void;
  onSortFieldChange: (value: SortField) => void;
  onActiveFilterChange: (value: ActiveFilter) => void;
};

/** 選手一覧の検索・並べ替え・フィルターバー */
export function PlayerSearchBar({
  search,
  sortField,
  sortOrder,
  activeFilter,
  onSearchChange,
  onSortFieldChange,
  onActiveFilterChange,
}: PlayerSearchBarProps) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="flex-1">
        <KanaInput
          id="search"
          placeholder="選手名で検索"
          value={search}
          onChange={onSearchChange}
        />
      </div>
      <div className="w-full sm:w-36">
        <ActiveFilterSelect value={activeFilter} onChange={onActiveFilterChange} />
      </div>
      <div className="w-full sm:w-36">
        <SortFieldSelect value={sortField} onChange={onSortFieldChange} order={sortOrder} />
      </div>
    </div>
  );
}
