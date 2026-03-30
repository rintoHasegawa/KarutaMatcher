'use client';

import { SEARCH_TIME_OPTIONS } from '@/constants/match';

type SearchTimeSelectorProps = {
  value: number;
  onChange: (ms: number) => void;
};

/** 探索時間上限の設定コンポーネント */
export function SearchTimeSelector({ value, onChange }: SearchTimeSelectorProps) {
  return (
    <div className="flex items-center gap-2">
      <label className="text-sm font-medium text-gray-700">探索時間:</label>
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="rounded-md border border-gray-300 px-2 py-1.5 text-sm"
      >
        {SEARCH_TIME_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
