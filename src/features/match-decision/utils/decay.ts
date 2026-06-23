import { DAY_DECAY_DAYS } from '@/constants/match';

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/**
 * 日数減衰の重みを計算する
 * 対象日が新しいほど 1 に近づき，古いほど 0 に近づく（DAY_DECAY_DAYS 日でゼロ）
 * @param dateStr - 対象日（ISO 形式の日付文字列）
 * @param todayMs - 基準日のエポックミリ秒
 */
export function dayDecayWeight(dateStr: string, todayMs: number): number {
  const daysAgo = Math.max(0, (todayMs - new Date(dateStr).getTime()) / MS_PER_DAY);
  return Math.max(0, (DAY_DECAY_DAYS - daysAgo) / DAY_DECAY_DAYS);
}
