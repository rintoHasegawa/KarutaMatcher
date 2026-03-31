'use client';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { PLAYER_SORT_FIELDS } from '@/constants/player';
import type { PlayerSortField, PlayerSortOrder } from '@/constants/player';

type PlayerSearchBarProps = {
  search: string;
  sortField: PlayerSortField;
  sortOrder: PlayerSortOrder;
  onSearchChange: (value: string) => void;
  onSortFieldChange: (value: PlayerSortField) => void;
  onSortOrderToggle: () => void;
};

/** 選手一覧の検索・並べ替えバー */
export function PlayerSearchBar({
  search,
  sortField,
  sortOrder,
  onSearchChange,
  onSortFieldChange,
  onSortOrderToggle,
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
      <div className="flex items-end gap-2">
        <div className="w-32">
          <Select
            id="sort-field"
            options={sortOptions}
            value={sortField}
            onChange={(e) => onSortFieldChange(e.target.value as PlayerSortField)}
          />
        </div>
        <Button
          variant="secondary"
          onClick={onSortOrderToggle}
          className="whitespace-nowrap px-3"
          aria-label={sortOrder === 'asc' ? '昇順' : '降順'}
        >
          {sortOrder === 'asc' ? '↑ 昇順' : '↓ 降順'}
        </Button>
      </div>
    </div>
  );
}
