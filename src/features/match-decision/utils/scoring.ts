import {
  RANK_VALUES,
  CONSECUTIVE_MATCH_LOOKBACK,
  CONSECUTIVE_MATCH_NOTE,
} from '@/constants/match';

import type { MatchPlayer, MatchRecord, MatchPair, SearchSettings } from './types';

/**
 * 2 選手間の級差を計算する
 * @param rankA - 選手 A の級（A〜F）
 * @param rankB - 選手 B の級（A〜F）
 * @returns 級差の絶対値
 */
export function calculateRankDiff(rankA: string, rankB: string): number {
  const valueA = RANK_VALUES[rankA] ?? 0;
  const valueB = RANK_VALUES[rankB] ?? 0;
  return Math.abs(valueA - valueB);
}

/**
 * 選手 ID のペアキーを生成する（順序に依存しない）
 */
export function pairKey(id1: string, id2: string): string {
  return id1 < id2 ? `${id1}:${id2}` : `${id2}:${id1}`;
}

/**
 * 各選手の直近 N 試合の対戦相手マップを構築する
 * @param history - 参照期間内の対戦履歴（日付・試合番号の降順でソート済み想定）
 * @param lookback - 直近何試合分を対象とするか
 * @returns 選手 ID → 直近の対戦相手 ID の Set
 */
export function buildRecentOpponentMap(
  history: MatchRecord[],
  lookback: number = CONSECUTIVE_MATCH_LOOKBACK,
): Map<string, Set<string>> {
  const recentOpponents = new Map<string, Set<string>>();

  // 各選手の試合数カウンター
  const matchCounts = new Map<string, number>();

  for (const match of history) {
    const p1 = match.player1_id;
    const p2 = match.player2_id;

    const count1 = matchCounts.get(p1) ?? 0;
    const count2 = matchCounts.get(p2) ?? 0;

    if (count1 < lookback) {
      if (!recentOpponents.has(p1)) recentOpponents.set(p1, new Set());
      recentOpponents.get(p1)!.add(p2);
      matchCounts.set(p1, count1 + 1);
    }

    if (count2 < lookback) {
      if (!recentOpponents.has(p2)) recentOpponents.set(p2, new Set());
      recentOpponents.get(p2)!.add(p1);
      matchCounts.set(p2, count2 + 1);
    }
  }

  return recentOpponents;
}

/**
 * ペアが連続対戦違反かどうか判定する
 */
export function isConsecutiveViolation(
  pair: { player1Id: string; player2Id: string },
  recentOpponents: Map<string, Set<string>>,
): boolean {
  const opponents1 = recentOpponents.get(pair.player1Id);
  const opponents2 = recentOpponents.get(pair.player2Id);
  return (
    (opponents1 !== undefined && opponents1.has(pair.player2Id)) ||
    (opponents2 !== undefined && opponents2.has(pair.player1Id))
  );
}

/**
 * 連続対戦違反の数を数える
 */
export function countConsecutiveViolations(
  pairs: { player1Id: string; player2Id: string }[],
  recentOpponents: Map<string, Set<string>>,
): number {
  let violations = 0;
  for (const pair of pairs) {
    if (isConsecutiveViolation(pair, recentOpponents)) {
      violations++;
    }
  }
  return violations;
}

/**
 * ペア間の対戦回数マップを構築する
 * @param history - 対戦履歴
 * @returns ペアキー → 対戦回数
 */
export function buildMatchCountMap(history: MatchRecord[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of history) {
    const key = pairKey(match.player1_id, match.player2_id);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * 対戦経験スコアを計算する
 * 未対戦ペアや対戦が少ないペアほどスコアが低い（優先される）
 */
export function calculateExperienceScore(
  pairs: { player1Id: string; player2Id: string }[],
  matchCountMap: Map<string, number>,
): number {
  let score = 0;
  for (const pair of pairs) {
    const key = pairKey(pair.player1Id, pair.player2Id);
    const count = matchCountMap.get(key) ?? 0;
    score += count;
  }
  return score;
}

/**
 * 級差偏りスコアを計算する
 * 各選手の直近の対戦相手との級差の分散を合計する
 */
export function calculateBiasScore(
  pairs: { player1Id: string; player2Id: string }[],
  players: MatchPlayer[],
  history: MatchRecord[],
): number {
  const playerMap = new Map(players.map((p) => [p.id, p]));

  // 各選手の直近対戦相手との級差リストを構築
  const recentDiffs = new Map<string, number[]>();
  for (const match of history.slice(0, 20)) {
    const p1 = playerMap.get(match.player1_id);
    const p2 = playerMap.get(match.player2_id);
    if (!p1 || !p2) continue;
    const diff = calculateRankDiff(p1.rank, p2.rank);

    if (!recentDiffs.has(p1.id)) recentDiffs.set(p1.id, []);
    if (!recentDiffs.has(p2.id)) recentDiffs.set(p2.id, []);
    recentDiffs.get(p1.id)!.push(diff);
    recentDiffs.get(p2.id)!.push(diff);
  }

  // 今回の組み合わせを追加して分散を計算
  let totalVariance = 0;
  for (const pair of pairs) {
    const p1 = playerMap.get(pair.player1Id);
    const p2 = playerMap.get(pair.player2Id);
    if (!p1 || !p2) continue;
    const diff = calculateRankDiff(p1.rank, p2.rank);

    const diffs1 = [...(recentDiffs.get(p1.id) ?? []), diff];
    const diffs2 = [...(recentDiffs.get(p2.id) ?? []), diff];

    totalVariance += calculateVariance(diffs1) + calculateVariance(diffs2);
  }

  return totalVariance;
}

/** 配列の分散を計算する */
export function calculateVariance(values: number[]): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  return values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
}

/**
 * 対戦案の合計スコアを計算する
 */
export function calculateTotalScore(
  pairs: { player1Id: string; player2Id: string }[],
  players: MatchPlayer[],
  history: MatchRecord[],
  settings: SearchSettings,
): number {
  const recentOpponents = buildRecentOpponentMap(history);
  const matchCountMap = buildMatchCountMap(history);
  const playerMap = new Map(players.map((p) => [p.id, p]));

  const violations = countConsecutiveViolations(pairs, recentOpponents);

  let rankDiffSum = 0;
  for (const pair of pairs) {
    const p1 = playerMap.get(pair.player1Id);
    const p2 = playerMap.get(pair.player2Id);
    if (p1 && p2) {
      rankDiffSum += calculateRankDiff(p1.rank, p2.rank);
    }
  }

  const experienceScore = calculateExperienceScore(pairs, matchCountMap);
  const biasScore = calculateBiasScore(pairs, players, history);

  return (
    violations * settings.weights.W1 +
    rankDiffSum * settings.weights.W2 +
    experienceScore * settings.weights.W3 +
    biasScore * settings.weights.W4
  );
}

/**
 * ペアリストに連続対戦違反の注釈を付与して MatchPair を生成する
 */
export function buildMatchPairs(
  pairs: { player1Id: string; player2Id: string }[],
  players: MatchPlayer[],
  history: MatchRecord[],
): MatchPair[] {
  const recentOpponents = buildRecentOpponentMap(history);
  const playerMap = new Map(players.map((p) => [p.id, p]));

  return pairs.map((pair) => {
    const player1 = playerMap.get(pair.player1Id)!;
    const player2 = playerMap.get(pair.player2Id)!;
    const rankDiff = calculateRankDiff(player1.rank, player2.rank);

    return {
      player1,
      player2,
      rankDiff,
      note: isConsecutiveViolation(pair, recentOpponents) ? CONSECUTIVE_MATCH_NOTE : '',
    };
  });
}
