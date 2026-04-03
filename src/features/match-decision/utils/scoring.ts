import {
  RANK_VALUES,
  CONSECUTIVE_MATCH_LOOKBACK,
  CONSECUTIVE_MATCH_NOTE,
  BIAS_LOOKBACK,
  DAY_DECAY_DAYS,
  COACH_BINDING_PENALTY,
  DEFAULT_WEIGHTS,
} from '@/constants/match';

import type { MatchPlayer, MatchRecord, MatchPair, MatchPreference, PreferenceMap, ScoreOptions } from './types';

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
 * ペア間の減衰付き対戦スコアマップを構築する
 * 各選手にとって何試合前か（インデックス減衰）× 何日前か（日数減衰）の積で重みを計算
 * @param history - 対戦履歴（新しい順）
 * @param today - 基準日（日数減衰の計算用）
 * @returns ペアキー → 減衰付きスコア合計
 */
export function buildMatchCountMap(history: MatchRecord[], today: Date): Map<string, number> {
  const scores = new Map<string, number>();
  const playerMatchIndex = new Map<string, number>();
  const N = BIAS_LOOKBACK + 1;
  const todayMs = today.getTime();

  for (const match of history) {
    const p1 = match.player1_id;
    const p2 = match.player2_id;
    const idx1 = playerMatchIndex.get(p1) ?? 0;
    const idx2 = playerMatchIndex.get(p2) ?? 0;

    // 両選手ともlookback範囲内の場合のみスコアに加算
    if (idx1 < BIAS_LOOKBACK && idx2 < BIAS_LOOKBACK) {
      // インデックス減衰（両選手の平均）
      const indexWeight1 = (N - idx1) / N;
      const indexWeight2 = (N - idx2) / N;
      const indexWeight = (indexWeight1 + indexWeight2) / 2;

      // 日数減衰
      const daysAgo = Math.max(0, (todayMs - new Date(match.date).getTime()) / (1000 * 60 * 60 * 24));
      const dayWeight = Math.max(0, (DAY_DECAY_DAYS - daysAgo) / DAY_DECAY_DAYS);

      const weight = indexWeight * dayWeight;
      if (weight > 0) {
        const key = pairKey(p1, p2);
        scores.set(key, (scores.get(key) ?? 0) + weight);
      }
    }

    // 選手のインデックスは常に進める
    playerMatchIndex.set(p1, idx1 + 1);
    playerMatchIndex.set(p2, idx2 + 1);
  }
  return scores;
}

/**
 * 対戦経験スコアを計算する
 * 直近で同じ相手と対戦したペアほどスコアが高い（避けられる）
 */
export function calculateExperienceScore(
  pairs: { player1Id: string; player2Id: string }[],
  matchCountMap: Map<string, number>,
): number {
  let score = 0;
  for (const pair of pairs) {
    const key = pairKey(pair.player1Id, pair.player2Id);
    score += matchCountMap.get(key) ?? 0;
  }
  return score;
}

/**
 * 符号付き級差を計算する（対戦相手の級 - 自分の級）
 * 正 = 格下と対戦、負 = 格上と対戦
 */
export function calculateSignedRankDiff(myRank: string, opponentRank: string): number {
  const myValue = RANK_VALUES[myRank] ?? 0;
  const oppValue = RANK_VALUES[opponentRank] ?? 0;
  return oppValue - myValue;
}

/**
 * 時間減衰付き加重平均偏差を計算する
 * @param candidateDiff - 候補試合の符号付き級差（index=0、最大重み）
 * @param historicalDiffs - 直近の履歴の符号付き級差（index=1〜、新しい順）
 * @returns 加重平均の絶対値（偏りが大きいほど高い）
 */
export function calculateWeightedDeviation(
  candidateDiff: number,
  historicalDiffs: number[],
): number {
  const N = BIAS_LOOKBACK + 1;
  const allDiffs = [candidateDiff, ...historicalDiffs];

  let weightedSum = 0;
  let totalWeight = 0;

  for (let i = 0; i < allDiffs.length; i++) {
    const weight = (N - i) / N;
    weightedSum += weight * allDiffs[i];
    totalWeight += weight;
  }

  if (totalWeight === 0) return 0;

  return Math.abs(weightedSum / totalWeight);
}

/**
 * 級差偏りスコアを計算する
 * 各選手の直近対戦の符号付き級差を時間減衰で加重平均し、偏りの合計を返す
 */
export function calculateBiasScore(
  pairs: { player1Id: string; player2Id: string }[],
  players: MatchPlayer[],
  history: MatchRecord[],
): number {
  const playerMap = new Map(players.map((p) => [p.id, p]));

  // 各選手の直近の符号付き級差履歴を構築（新しい順）
  const recentSignedDiffs = new Map<string, number[]>();
  const matchCounts = new Map<string, number>();

  for (const match of history) {
    const p1Id = match.player1_id;
    const p2Id = match.player2_id;
    if (!playerMap.has(p1Id) || !playerMap.has(p2Id)) continue;

    // 対戦時点の級を使用（級変更後も正確な偏りを計算するため）
    const p1Rank = match.player1_rank;
    const p2Rank = match.player2_rank;

    const count1 = matchCounts.get(p1Id) ?? 0;
    if (count1 < BIAS_LOOKBACK) {
      if (!recentSignedDiffs.has(p1Id)) recentSignedDiffs.set(p1Id, []);
      recentSignedDiffs.get(p1Id)!.push(calculateSignedRankDiff(p1Rank, p2Rank));
      matchCounts.set(p1Id, count1 + 1);
    }

    const count2 = matchCounts.get(p2Id) ?? 0;
    if (count2 < BIAS_LOOKBACK) {
      if (!recentSignedDiffs.has(p2Id)) recentSignedDiffs.set(p2Id, []);
      recentSignedDiffs.get(p2Id)!.push(calculateSignedRankDiff(p2Rank, p1Rank));
      matchCounts.set(p2Id, count2 + 1);
    }
  }

  // 各ペアの両選手について加重偏差を計算
  let totalDeviation = 0;

  for (const pair of pairs) {
    const p1 = playerMap.get(pair.player1Id);
    const p2 = playerMap.get(pair.player2Id);
    if (!p1 || !p2) continue;

    const newDiff1 = calculateSignedRankDiff(p1.rank, p2.rank);
    const newDiff2 = calculateSignedRankDiff(p2.rank, p1.rank);

    totalDeviation += calculateWeightedDeviation(newDiff1, recentSignedDiffs.get(p1.id) ?? []);
    totalDeviation += calculateWeightedDeviation(newDiff2, recentSignedDiffs.get(p2.id) ?? []);
  }

  return totalDeviation;
}

/**
 * 指導ペアの結合スコアを計算する
 * coached + coach のペアはボーナス、不一致はペナルティ
 */
function evaluateBinding(
  pref1: MatchPreference | undefined,
  pref2: MatchPreference | undefined,
): number {
  const isCoachPair =
    (pref1 === 'coached' && pref2 === 'coach') ||
    (pref1 === 'coach' && pref2 === 'coached');

  if (isCoachPair) return -COACH_BINDING_PENALTY;

  let penalty = 0;
  if (pref1 === 'coached' || pref1 === 'coach') penalty += COACH_BINDING_PENALTY;
  if (pref2 === 'coached' || pref2 === 'coach') penalty += COACH_BINDING_PENALTY;
  return penalty;
}

/**
 * 希望方向スコアを計算する（1選手分）
 * 希望に反する組み合わせほどスコアが高い
 */
function evaluateSpectrum(
  pref: MatchPreference | undefined,
  myRank: number,
  oppRank: number,
): number {
  if (!pref || pref === 'coached' || pref === 'coach' || pref === 'rest') return 0;

  const signedDiff = oppRank - myRank; // 正=格下、負=格上

  switch (pref) {
    case 'stronger':
      return Math.max(0, signedDiff + 1);
    case 'weaker':
      return Math.max(0, -signedDiff + 1);
    case 'even':
      return Math.abs(signedDiff);
    default:
      return 0;
  }
}

/**
 * 対戦希望スコアを計算する
 * @returns bindingScore（指導ペア結合、W1スケール）と spectrumScore（方向希望、W4で重み付け）
 */
export function calculatePreferenceScore(
  pairs: { player1Id: string; player2Id: string }[],
  players: MatchPlayer[],
  preferences: PreferenceMap,
): { bindingScore: number; spectrumScore: number } {
  if (preferences.size === 0) return { bindingScore: 0, spectrumScore: 0 };

  const playerMap = new Map(players.map((p) => [p.id, p]));
  let bindingScore = 0;
  let spectrumScore = 0;

  for (const pair of pairs) {
    const p1 = playerMap.get(pair.player1Id);
    const p2 = playerMap.get(pair.player2Id);
    if (!p1 || !p2) continue;

    const pref1 = preferences.get(p1.id);
    const pref2 = preferences.get(p2.id);
    const rank1 = RANK_VALUES[p1.rank] ?? 0;
    const rank2 = RANK_VALUES[p2.rank] ?? 0;

    bindingScore += evaluateBinding(pref1, pref2);
    spectrumScore += evaluateSpectrum(pref1, rank1, rank2);
    spectrumScore += evaluateSpectrum(pref2, rank2, rank1);
  }

  return { bindingScore, spectrumScore };
}

/**
 * 対戦案の合計スコアを計算する
 */
export function calculateTotalScore(
  pairs: { player1Id: string; player2Id: string }[],
  players: MatchPlayer[],
  history: MatchRecord[],
  options: ScoreOptions = {},
): number {
  const {
    settings = { timeLimitMs: 0, weights: { ...DEFAULT_WEIGHTS } },
    today = new Date(),
    preferences = new Map(),
  } = options;

  const recentOpponents = buildRecentOpponentMap(history);
  const matchCountMap = buildMatchCountMap(history, today);

  const violations = countConsecutiveViolations(pairs, recentOpponents);
  const experienceScore = calculateExperienceScore(pairs, matchCountMap);
  const biasScore = calculateBiasScore(pairs, players, history);
  const { bindingScore, spectrumScore } = calculatePreferenceScore(pairs, players, preferences);

  return (
    violations * settings.weights.W1 +
    bindingScore +
    experienceScore * settings.weights.W2 +
    biasScore * settings.weights.W3 +
    spectrumScore * settings.weights.W4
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
