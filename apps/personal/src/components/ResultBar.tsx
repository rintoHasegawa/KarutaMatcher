import type { Summary } from '@personal/utils/summary';

/**
 * 勝ち・負け・未記録の数を横棒で示す（数字は横に文字で出すので，読み上げからは外す）
 * @param max - 棒を端まで伸ばす対戦数（省略すると，その行の対戦数＝割合の棒になる）
 */
export function ResultBar({ summary, max }: { summary: Summary; max?: number }) {
  const total = Math.max(max ?? summary.matches, 1);
  const parts = [
    { key: 'win', count: summary.wins, className: 'fill-win' },
    { key: 'loss', count: summary.losses, className: 'fill-loss opacity-50' },
    { key: 'unrecorded', count: summary.unrecorded, className: 'fill-gray-300' },
  ];
  const offsets = parts.map((_, i) => parts.slice(0, i).reduce((sum, p) => sum + p.count, 0));
  return (
    <svg
      viewBox={`0 0 ${total} 1`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className="block h-2 w-full overflow-hidden rounded-full bg-gray-100"
    >
      {parts.map(({ key, count, className }, i) => (
        <rect key={key} x={offsets[i]} y={0} width={count} height={1} className={className} />
      ))}
    </svg>
  );
}
