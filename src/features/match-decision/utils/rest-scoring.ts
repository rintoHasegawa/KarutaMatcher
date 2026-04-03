import { DAY_DECAY_DAYS } from '@/constants/match';
import type { MatchPlayer, PreferenceMap } from './types';

/** 休み履歴レコード */
export type RestRecord = {
  player_id: string;
  date: string;
  match_no: number;
};

/** 休みスコアの減算ボーナス（「休み」希望の選手に適用） */
const REST_PREFERENCE_BONUS = -0.5;

/**
 * 各選手の休みスコアを計算する
 * スコアが高い = 最近よく休んでいる = 休み候補から外したい
 * スコアが低い = 最近休んでいない = 休み候補にしたい
 */
export function calculateRestScores(
  players: MatchPlayer[],
  restHistory: RestRecord[],
  preferences: PreferenceMap,
  today: Date = new Date(),
): Map<string, number> {
  const scores = new Map<string, number>();
  const todayMs = today.getTime();

  // 全員のスコアを 0 で初期化
  for (const p of players) {
    scores.set(p.id, 0);
  }

  // 休み履歴からスコアを積算（日数減衰付き）
  for (const rest of restHistory) {
    const current = scores.get(rest.player_id);
    if (current === undefined) continue;

    const daysAgo = Math.max(0, (todayMs - new Date(rest.date).getTime()) / (1000 * 60 * 60 * 24));
    const weight = Math.max(0, (DAY_DECAY_DAYS - daysAgo) / DAY_DECAY_DAYS);

    scores.set(rest.player_id, current + weight);
  }

  // 「休み」希望の選手はスコアを減算（休み候補になりやすくする）
  for (const [playerId, pref] of preferences) {
    if (pref === 'rest' && scores.has(playerId)) {
      scores.set(playerId, scores.get(playerId)! + REST_PREFERENCE_BONUS);
    }
  }

  return scores;
}

/**
 * 休みスコアが最も低い選手を選出する
 * 同スコアの場合はランダム
 */
export function selectRestPlayer(
  candidates: MatchPlayer[],
  restHistory: RestRecord[],
  preferences: PreferenceMap,
  today?: Date,
): MatchPlayer | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const scores = calculateRestScores(candidates, restHistory, preferences, today);

  let minScore = Infinity;
  const minPlayers: MatchPlayer[] = [];

  for (const player of candidates) {
    const score = scores.get(player.id) ?? 0;
    if (score < minScore) {
      minScore = score;
      minPlayers.length = 0;
      minPlayers.push(player);
    } else if (score === minScore) {
      minPlayers.push(player);
    }
  }

  // 同スコアならランダム
  return minPlayers[Math.floor(Math.random() * minPlayers.length)];
}
