import { RECENT_FORM_SIZE } from '@personal/constants/records';
import type { MatchRecord } from '@personal/types/records';

/** 勝敗が記録された対戦だけにする（未記録は調子・連勝の対象にせず，連勝も途切れさせない） */
function recorded(records: MatchRecord[]): MatchRecord[] {
  return records.filter((record) => record.result !== 'unrecorded');
}

/**
 * 直近の対戦（勝敗が記録されたもの）を古い順に返す
 * @param records - 新しい順
 */
export function recentForm(records: MatchRecord[]): MatchRecord[] {
  return recorded(records).slice(0, RECENT_FORM_SIZE).reverse();
}

/**
 * 今の連勝の数（最後に記録された対戦が負けなら 0）
 * @param records - 新しい順
 */
export function currentWinStreak(records: MatchRecord[]): number {
  const results = recorded(records);
  const lastLoss = results.findIndex((record) => record.result === 'loss');
  return lastLoss === -1 ? results.length : lastLoss;
}

/**
 * 最も長い連勝の数
 * @param records - 新しい順（逆でも同じ）
 */
export function longestWinStreak(records: MatchRecord[]): number {
  let longest = 0;
  let current = 0;
  for (const record of recorded(records)) {
    current = record.result === 'win' ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}
