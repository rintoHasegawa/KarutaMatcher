/**
 * 前の練習日の参加者を，対戦・休みの履歴から求める（純粋関数）
 */

import type { RestRecord } from './rest-scoring';
import type { MatchRecord } from './types';

/** 前回の参加者 */
export type PreviousParticipants = {
  /** 前回の日付（YYYY-MM-DD） */
  date: string;
  /** その日の対戦に出た選手と休みになった選手（重複なし．今は削除・非アクティブの選手も含む） */
  playerIds: string[];
};

/**
 * 前回（対戦か休みの記録がある，today より前で最も新しい日）の参加者を求める
 * @param today - 画面の日付（YYYY-MM-DD）
 * @returns 前回の記録が無ければ null
 */
export function findPreviousParticipants(
  history: Pick<MatchRecord, 'date' | 'player1_id' | 'player2_id'>[],
  restHistory: Pick<RestRecord, 'date' | 'player_id'>[],
  today: string,
): PreviousParticipants | null {
  let date: string | null = null;
  for (const record of [...history, ...restHistory]) {
    if (record.date < today && (date === null || record.date > date)) date = record.date;
  }
  if (date === null) return null;

  const playerIds = new Set<string>();
  for (const match of history) {
    if (match.date !== date) continue;
    playerIds.add(match.player1_id);
    playerIds.add(match.player2_id);
  }
  for (const rest of restHistory) {
    if (rest.date === date) playerIds.add(rest.player_id);
  }
  return { date, playerIds: [...playerIds] };
}

/** 前回の日付の短い表示（「12/18」．今年でなければ「2025/12/18」） */
export function formatPreviousDate(date: string, today: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const monthDay = `${month}/${day}`;
  return date.slice(0, 4) === today.slice(0, 4) ? monthDay : `${year}/${monthDay}`;
}
