import { formatWinLoss, formatWinRate } from '@personal/utils/format';
import type { Summary } from '@personal/utils/summary';

/** 行の右端に出す勝敗と勝率 */
export function WinLossRate({ summary }: { summary: Summary }) {
  return (
    <span className="shrink-0 text-xs text-gray-600">
      {formatWinLoss(summary)}
      {/* 余白だけで離すと，コピーや読み上げで「未記録12」と「55.9%」がつながる */}{' '}
      <span className="ml-1 inline-block min-w-14 text-right text-base font-bold text-gray-900 tabular-nums">
        {formatWinRate(summary)}
      </span>
    </span>
  );
}
