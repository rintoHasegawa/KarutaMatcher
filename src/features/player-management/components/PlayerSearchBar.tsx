'use client';

import { useRef } from 'react';

import { Input } from '@/components/ui/Input';
import { SortFieldSelect } from '@/components/ui/SortFieldSelect';
import type { SortField } from '@/constants/sort';
import { toKatakana } from '@/utils/kana';

type PlayerSearchBarProps = {
  search: string;
  sortField: SortField;
  sortOrder?: SortField[];
  onSearchChange: (value: string) => void;
  onSortFieldChange: (value: SortField) => void;
};

/** 選手一覧の検索・並べ替えバー */
export function PlayerSearchBar({
  search,
  sortField,
  sortOrder,
  onSearchChange,
  onSortFieldChange,
}: PlayerSearchBarProps) {
  const composingRef = useRef(false);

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
      <div className="w-full sm:w-40">
        <SortFieldSelect value={sortField} onChange={onSortFieldChange} order={sortOrder} />
      </div>
    </div>
  );
}
