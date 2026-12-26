import type { MatchResult } from '@personal/types/records';
import { RESULT_LABELS } from '@personal/utils/format';

const MARKS: Record<MatchResult, { symbol: string; className: string }> = {
  win: { symbol: '○', className: 'bg-win-soft text-win' },
  loss: { symbol: '×', className: 'bg-loss-soft text-loss' },
  unrecorded: { symbol: '−', className: 'bg-gray-100 text-gray-600' },
};

/** 勝敗の印（色だけに頼らず，記号でも分かるようにする） */
export function ResultMark({
  result,
  size = 'md',
}: {
  result: MatchResult;
  /** fill は親の幅に合わせる（狭い画面でも直近の 10 個を 1 行に並べるため） */
  size?: 'md' | 'fill';
}) {
  const { symbol, className } = MARKS[result];
  return (
    <span
      role="img"
      aria-label={RESULT_LABELS[result]}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold ${className} ${
        size === 'md' ? 'h-9 w-9 text-lg' : 'aspect-square w-full text-sm'
      }`}
    >
      {symbol}
    </span>
  );
}
