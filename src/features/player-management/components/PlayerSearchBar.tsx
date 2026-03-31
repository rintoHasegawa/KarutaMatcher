'use client';

import { useRef } from 'react';

import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { SortFieldSelect } from '@/components/ui/SortFieldSelect';
import { ACTIVE_FILTER_OPTIONS } from '@/constants/player';
import type { ActiveFilter } from '@/constants/player';
import type { SortField } from '@/constants/sort';
import { toKatakana } from '@/utils/kana';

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
  const composingRef = useRef(false);

  const activeOptions = ACTIVE_FILTER_OPTIONS.map((o) => ({ value: o.value, label: o.label }));

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="flex-1">
        <Input
          id="search"
          placeholder="選手名で検索"
          value={search}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={(e) => {
            composingRef.current = false;
            onSearchChange(toKatakana((e.target as HTMLInputElement).value));
          }}
          onChange={(e) => {
            if (composingRef.current) {
              onSearchChange(e.target.value);
            } else {
              onSearchChange(toKatakana(e.target.value));
            }
          }}
        />
      </div>
      <div className="w-full sm:w-36">
        <Select
          id="active-filter"
          options={activeOptions}
          value={activeFilter}
          onChange={(e) => onActiveFilterChange(e.target.value as ActiveFilter)}
        />
      </div>
      <div className="w-full sm:w-36">
        <SortFieldSelect value={sortField} onChange={onSortFieldChange} order={sortOrder} />
      </div>
    </div>
  );
}
