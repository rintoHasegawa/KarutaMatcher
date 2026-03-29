'use client';

import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { PLAYER_SORT_OPTIONS } from '@/constants/player';
import type { PlayerSortOption } from '@/constants/player';

type PlayerSearchBarProps = {
  search: string;
  sort: PlayerSortOption;
  onSearchChange: (value: string) => void;
  onSortChange: (value: PlayerSortOption) => void;
};

/** 選手一覧の検索・並べ替えバー */
export function PlayerSearchBar({
  search,
  sort,
  onSearchChange,
  onSortChange,
}: PlayerSearchBarProps) {
  const sortOptions = PLAYER_SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label }));

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="flex-1">
        <Input
          id="search"
          placeholder="選手名で検索"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </div>
      <div className="w-full sm:w-48">
        <Select
          id="sort"
          options={sortOptions}
          value={sort}
          onChange={(e) => onSortChange(e.target.value as PlayerSortOption)}
        />
      </div>
    </div>
  );
}
