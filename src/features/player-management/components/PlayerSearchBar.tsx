'use client';

import { ActiveFilterSelect } from '@/components/ui/ActiveFilterSelect';
import { Input } from '@/components/ui/Input';
import { PLAYER_SEARCH_PLACEHOLDER, type ActiveFilter } from '@/constants/player';

type PlayerSearchBarProps = {
  search: string;
  activeFilter: ActiveFilter;
  onSearchChange: (value: string) => void;
  onActiveFilterChange: (value: ActiveFilter) => void;
};

/** 選手一覧の検索・フィルターバー */
export function PlayerSearchBar({
  search,
  activeFilter,
  onSearchChange,
  onActiveFilterChange,
}: PlayerSearchBarProps) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="flex-1">
        <Input
          id="search"
          placeholder={PLAYER_SEARCH_PLACEHOLDER}
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </div>
      <div className="w-full sm:w-36">
        <ActiveFilterSelect value={activeFilter} onChange={onActiveFilterChange} />
      </div>
    </div>
  );
}
