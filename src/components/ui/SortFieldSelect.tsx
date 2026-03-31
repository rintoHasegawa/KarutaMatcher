'use client';

import { Select } from '@/components/ui/Select';
import { SORT_FIELDS } from '@/constants/sort';
import type { SortField } from '@/constants/sort';

type SortFieldSelectProps = {
  value: SortField;
  onChange: (value: SortField) => void;
};

/** 共通のソート項目ドロップダウン */
export function SortFieldSelect({ value, onChange }: SortFieldSelectProps) {
  const options = SORT_FIELDS.map((o) => ({ value: o.value, label: o.label }));

  return (
    <Select
      id="sort-field"
      options={options}
      value={value}
      onChange={(e) => onChange(e.target.value as SortField)}
    />
  );
}
