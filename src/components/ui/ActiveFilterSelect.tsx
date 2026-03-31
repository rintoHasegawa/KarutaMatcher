'use client';

import { Select } from '@/components/ui/Select';
import { ACTIVE_FILTER_OPTIONS } from '@/constants/player';
import type { ActiveFilter } from '@/constants/player';

type ActiveFilterSelectProps = {
  value: ActiveFilter;
  onChange: (value: ActiveFilter) => void;
};

/** アクティブ/非アクティブ/すべてのフィルタドロップダウン */
export function ActiveFilterSelect({ value, onChange }: ActiveFilterSelectProps) {
  const options = ACTIVE_FILTER_OPTIONS.map((o) => ({ value: o.value, label: o.label }));

  return (
    <Select
      id="active-filter"
      options={options}
      value={value}
      onChange={(e) => onChange(e.target.value as ActiveFilter)}
    />
  );
}
