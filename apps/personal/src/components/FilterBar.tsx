'use client';

import { useRecords } from '@personal/contexts/records-context';
import { PERIOD_OPTIONS, type PeriodKey } from '@personal/utils/period';
import { ALL_CLUBS } from '@personal/utils/stored-filter';

import { FilterStatus } from './FilterStatus';

const FIELD_CLASS = 'min-h-11 w-full min-w-0 rounded-lg border border-gray-300 px-3 text-gray-900';

/** かるた会と期間の絞り込み（選んだ内容は，画面を切り替えても，開き直しても引き継ぐ） */
export function FilterBar({ showPeriod = true }: { showPeriod?: boolean }) {
  const { records, clubId, period, customRange, periodLabel, updateFilter } = useRecords();
  const hasClubSelect = records.clubs.length > 1;

  return (
    <div className="space-y-2">
      <div className="flex gap-2 empty:hidden">
        {hasClubSelect && (
          <select
            aria-label="かるた会"
            value={clubId}
            onChange={(e) => updateFilter({ clubId: e.target.value })}
            className={FIELD_CLASS}
          >
            <option value={ALL_CLUBS}>すべての会</option>
            {records.clubs.map((club) => (
              <option key={club.id} value={club.id}>
                {club.name}
              </option>
            ))}
          </select>
        )}
        {showPeriod && (
          <select
            aria-label="期間"
            value={period}
            onChange={(e) => updateFilter({ period: e.target.value as PeriodKey })}
            className={FIELD_CLASS}
          >
            {PERIOD_OPTIONS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </div>
      {showPeriod && period === 'custom' && (
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ['from', '開始日'],
              ['to', '終了日'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="min-w-0 text-xs text-gray-600">
              {label}
              <input
                type="date"
                value={customRange[key] ?? ''}
                onChange={(e) =>
                  updateFilter({ customRange: { ...customRange, [key]: e.target.value || null } })
                }
                className={`${FIELD_CLASS} mt-1 appearance-none`}
              />
            </label>
          ))}
        </div>
      )}
      <FilterStatus
        note={
          !showPeriod && periodLabel !== null
            ? 'カレンダーは月を送って見るので、期間の選択は使いません。'
            : undefined
        }
      />
    </div>
  );
}
