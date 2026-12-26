import type { ReactNode } from 'react';

import type { Summary } from '@personal/utils/summary';

import { ResultBar } from './ResultBar';
import { WinLossRate } from './WinLossRate';

/** 項目ごとの成績を，横スクロールの要らない行で並べる */
export function SummaryRows({
  rows,
  scaleByMatches = false,
}: {
  rows: { key: string | number; label: ReactNode; summary: Summary }[];
  /** 棒の長さで対戦数も比べられるようにする（false は勝ち負けの割合だけ） */
  scaleByMatches?: boolean;
}) {
  const max = scaleByMatches
    ? rows.reduce((value, row) => Math.max(value, row.summary.matches), 0)
    : undefined;
  return (
    <ul className="divide-y divide-gray-200">
      {rows.map(({ key, label, summary }) => (
        <li key={key} className="py-2.5 first:pt-0 last:pb-0">
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 text-sm font-medium">{label}</span>
            {summary.matches === 0 ? (
              <span className="shrink-0 text-xs text-gray-600">対戦なし</span>
            ) : (
              <WinLossRate summary={summary} />
            )}
          </div>
          {summary.matches > 0 && (
            <div className="mt-1.5">
              <ResultBar summary={summary} max={max} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
