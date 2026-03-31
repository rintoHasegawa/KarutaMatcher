import { RANK_LABELS, RANK_COLORS } from '@/constants/rank';
import type { Rank } from '@/constants/rank';

type RankBadgeProps = {
  rank: string;
  className?: string;
};

/** 級をカラーバッジで表示する共通コンポーネント */
export function RankBadge({ rank, className = '' }: RankBadgeProps) {
  const colors = RANK_COLORS[rank as Rank];
  const label = RANK_LABELS[rank as Rank] ?? rank;

  if (!colors) {
    return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium bg-gray-100 text-gray-600 ${className}`}>{label}</span>;
  }

  return (
    <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${colors.bg} ${colors.text} ${className}`}>
      {label}
    </span>
  );
}
