import type { MatchResult } from '@personal/types/records';
import type { Summary } from '@personal/utils/summary';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

/** 勝敗の表記 */
export const RESULT_LABELS: Record<MatchResult, string> = {
  win: '勝ち',
  loss: '負け',
  unrecorded: '未記録',
};

/** 日付（YYYY-MM-DD）を「2026年12月25日（金）」にする */
export function formatDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${year}年${month}月${day}日（${weekday}）`;
}

/**
 * 勝率の表記．勝敗が 1 試合も記録されていなければ「-」．
 * かるた会アプリの統計は，未記録の対戦だけの選手を「0%」と出すが，全敗と区別が付かないため数字を出さない
 */
export function formatWinRate({
  wins,
  losses,
  winRate,
}: Pick<Summary, 'wins' | 'losses' | 'winRate'>): string {
  return wins + losses > 0 ? `${winRate}%` : '-';
}

/** 「5勝3敗」．未記録があれば「5勝3敗・未記録1」 */
export function formatWinLoss({
  wins,
  losses,
  unrecorded,
}: Pick<Summary, 'wins' | 'losses' | 'unrecorded'>): string {
  const base = `${wins}勝${losses}敗`;
  return unrecorded > 0 ? `${base}・未記録${unrecorded}` : base;
}

/** 枚数差の表記．勝ちは「+5枚」，負けは「-5枚」，勝敗が未記録なら符号なし */
export function formatCardDiff(cardDiff: number, result: MatchResult): string {
  // 0 枚差に符号は付けない
  const sign = cardDiff === 0 ? '' : { win: '+', loss: '-', unrecorded: '' }[result];
  return `${sign}${cardDiff}枚`;
}
