'use client';

import {
  REFERENCE_PERIOD_TYPES,
  DEFAULT_RECENT_DAYS,
  DEFAULT_RECENT_MATCHES,
} from '@/constants/match';

import type { ReferencePeriod } from '../utils/types';

type ReferencePeriodSelectorProps = {
  value: ReferencePeriod;
  onChange: (period: ReferencePeriod) => void;
};

/** 参照期間設定コンポーネント */
export function ReferencePeriodSelector({
  value,
  onChange,
}: ReferencePeriodSelectorProps) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-gray-700">参照期間</h3>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1 text-sm">
          <input
            type="radio"
            name="period"
            checked={value.type === REFERENCE_PERIOD_TYPES.ALL}
            onChange={() => onChange({ type: REFERENCE_PERIOD_TYPES.ALL })}
          />
          全期間
        </label>

        <label className="flex items-center gap-1 text-sm">
          <input
            type="radio"
            name="period"
            checked={value.type === REFERENCE_PERIOD_TYPES.RECENT_DAYS}
            onChange={() =>
              onChange({
                type: REFERENCE_PERIOD_TYPES.RECENT_DAYS,
                days: value.days ?? DEFAULT_RECENT_DAYS,
              })
            }
          />
          直近
          <input
            type="number"
            min={1}
            max={365}
            value={value.days ?? DEFAULT_RECENT_DAYS}
            onChange={(e) =>
              onChange({
                type: REFERENCE_PERIOD_TYPES.RECENT_DAYS,
                days: Number(e.target.value) || DEFAULT_RECENT_DAYS,
              })
            }
            disabled={value.type !== REFERENCE_PERIOD_TYPES.RECENT_DAYS}
            className="w-16 rounded border border-gray-300 px-2 py-0.5 text-sm disabled:bg-gray-100"
          />
          日間
        </label>

        <label className="flex items-center gap-1 text-sm">
          <input
            type="radio"
            name="period"
            checked={value.type === REFERENCE_PERIOD_TYPES.RECENT_MATCHES}
            onChange={() =>
              onChange({
                type: REFERENCE_PERIOD_TYPES.RECENT_MATCHES,
                matches: value.matches ?? DEFAULT_RECENT_MATCHES,
              })
            }
          />
          直近
          <input
            type="number"
            min={1}
            max={100}
            value={value.matches ?? DEFAULT_RECENT_MATCHES}
            onChange={(e) =>
              onChange({
                type: REFERENCE_PERIOD_TYPES.RECENT_MATCHES,
                matches: Number(e.target.value) || DEFAULT_RECENT_MATCHES,
              })
            }
            disabled={value.type !== REFERENCE_PERIOD_TYPES.RECENT_MATCHES}
            className="w-16 rounded border border-gray-300 px-2 py-0.5 text-sm disabled:bg-gray-100"
          />
          試合
        </label>
      </div>
    </div>
  );
}
