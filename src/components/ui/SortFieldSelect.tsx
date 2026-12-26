'use client';

import { useMemo } from 'react';

import { Select } from '@/components/ui/Select';
import { SORT_FIELDS } from '@/constants/sort';
import type { SortField } from '@/constants/sort';

type SortFieldSelectProps = {
  /** 選択中の項目（どの選択肢にも当てはまらない並び順のときは空文字にし，placeholder でその並び順を示す） */
  value: SortField | '';
  onChange: (value: SortField) => void;
  /** 選択肢の表示順（設定画面で変更した順序） */
  order?: SortField[];
  placeholder?: string;
};

/** 共通のソート項目ドロップダウン */
export function SortFieldSelect({ value, onChange, order, placeholder }: SortFieldSelectProps) {
  const options = useMemo(() => {
    const labelMap = new Map(SORT_FIELDS.map((o) => [o.value, o.label]));
    const fieldOrder = order ?? SORT_FIELDS.map((o) => o.value);
    return fieldOrder.map((v) => ({ value: v, label: labelMap.get(v) ?? v }));
  }, [order]);

  return (
    <Select
      id="sort-field"
      options={options}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value as SortField)}
    />
  );
}
