'use client';

import { useRecords } from '@personal/contexts/records-context';

/** 今の絞り込みと，それを解除するボタン（絞り込んでいなければ出さない） */
export function FilterStatus({ note }: { note?: string }) {
  const { clubLabel, periodLabel, scopeLabel, resetFilter } = useRecords();
  if (clubLabel === null && periodLabel === null) return null;
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-accent-soft pl-3 text-sm text-accent">
      <p className="min-w-0 py-2 wrap-anywhere">
        <strong>{scopeLabel}</strong> で絞り込み中
        {note && <span className="block text-xs text-gray-600">{note}</span>}
      </p>
      <button type="button" onClick={resetFilter} className="min-h-11 shrink-0 px-3 underline">
        解除
      </button>
    </div>
  );
}
