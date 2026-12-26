import type { MatchRecord, RestRecord } from '@personal/types/records';

/** 1 日の記録 */
export type PracticeDay = { date: string; matches: MatchRecord[]; rests: RestRecord[] };

/**
 * 対戦と休みを日付ごとにまとめる（新しい日付が先．日の中は渡された順）．
 * 休みの試合も，練習に参加した日として数える（かるた会アプリの参加人数の数え方と同じ）．
 * 同じ日に複数のかるた会で練習しても 1 日にまとまる
 */
export function groupByDay(matches: MatchRecord[], rests: RestRecord[]): PracticeDay[] {
  const days = new Map<string, PracticeDay>();
  const dayOf = (date: string) => {
    let day = days.get(date);
    if (!day) {
      day = { date, matches: [], rests: [] };
      days.set(date, day);
    }
    return day;
  };
  for (const match of matches) dayOf(match.date).matches.push(match);
  for (const rest of rests) dayOf(rest.date).rests.push(rest);
  return [...days.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}
