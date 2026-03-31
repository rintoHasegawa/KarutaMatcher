'use client';

import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { PLAYER_SORT_FIELDS } from '@/constants/player';
import type { PlayerSortField } from '@/constants/player';

type PlayerSearchBarProps = {
  search: string;
  sortField: PlayerSortField;
  onSearchChange: (value: string) => void;
  onSortFieldChange: (value: PlayerSortField) => void;
};

/** 選手一覧の検索・並べ替えバー */
export function PlayerSearchBar({
  search,
  sortField,
  onSearchChange,
  onSortFieldChange,
}: PlayerSearchBarProps) {
  const sortOptions = PLAYER_SORT_FIELDS.map((o) => ({ value: o.value, label: o.label }));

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
      <div className="w-full sm:w-40">
        <Select
          id="sort-field"
          options={sortOptions}
          value={sortField}
          onChange={(e) => onSortFieldChange(e.target.value as PlayerSortField)}
        />
      </div>
    </div>
  );
}
