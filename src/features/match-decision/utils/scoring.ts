import {
  RANK_VALUES,
  CONSECUTIVE_MATCH_LOOKBACK,
  CONSECUTIVE_MATCH_NOTE,
  BIAS_LOOKBACK,
  COACH_BINDING_PENALTY,
  DEFAULT_WEIGHTS,
} from '@/constants/match';
import { mapById } from '@/utils/collection';

import { dayDecayWeight } from './decay';

import type { MatchPlayer, MatchRecord, MatchPair, MatchPreference, PreferenceMap, ScoreOptions, SearchSettings } from './types';

// 直近ほど重みを大きくするための正規化係数（index=0 が最大重み、index=BIAS_LOOKBACK で最小）
const BIAS_WEIGHT_SPAN = BIAS_LOOKBACK + 1;

/**
 * 何試合前か（index）を時間減衰の重みに変換する
 * index=0（最新）で 1.0 に近く、index が古くなるほど小さくなる
 */
function indexWeight(index: number): number {
  return (BIAS_WEIGHT_SPAN - index) / BIAS_WEIGHT_SPAN;
}

/**
 * 履歴を選手ごとに走査し、各選手について lookback 件までコレクションへ蓄積する
 * @param history - 対戦履歴（新しい順）
 * @param lookback - 選手あたりの蓄積上限
 * @param accumulate - 蓄積対象の Map・対象選手 ID・相手選手 ID・対戦レコードを受け取り、1 件蓄積する
 */
function accumulatePerPlayer<T>(
  history: MatchRecord[],
  lookback: number,
  accumulate: (store: Map<string, T>, selfId: string, opponentId: string, match: MatchRecord) => void,
): Map<string, T> {
  const store = new Map<string, T>();
  const counts = new Map<string, number>();

  for (const match of history) {
    const p1 = match.player1_id;
    const p2 = match.player2_id;

    const count1 = counts.get(p1) ?? 0;
    if (count1 < lookback) {
      accumulate(store, p1, p2, match);
      counts.set(p1, count1 + 1);
    }

    const count2 = counts.get(p2) ?? 0;
    if (count2 < lookback) {
      accumulate(store, p2, p1, match);
      counts.set(p2, count2 + 1);
    }
  }

  return store;
}

/** coached / coach のいずれか（指導ペアの当事者）か判定する */
function isCoachRole(pref: MatchPreference | undefined): boolean {
  return pref === 'coached' || pref === 'coach';
}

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
  return accumulatePerPlayer<Set<string>>(history, lookback, (store, selfId, opponentId) => {
    if (!store.has(selfId)) store.set(selfId, new Set());
    store.get(selfId)!.add(opponentId);
  });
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
  const todayMs = today.getTime();

  for (const match of history) {
    const p1 = match.player1_id;
    const p2 = match.player2_id;
    const idx1 = playerMatchIndex.get(p1) ?? 0;
    const idx2 = playerMatchIndex.get(p2) ?? 0;

    // 両選手ともlookback範囲内の場合のみスコアに加算
    if (idx1 < BIAS_LOOKBACK && idx2 < BIAS_LOOKBACK) {
      // インデックス減衰（両選手の平均）
      const avgIndexWeight = (indexWeight(idx1) + indexWeight(idx2)) / 2;

      // 日数減衰
      const dayWeight = dayDecayWeight(match.date, todayMs);

      const weight = avgIndexWeight * dayWeight;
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
  const allDiffs = [candidateDiff, ...historicalDiffs];

  let weightedSum = 0;
  let totalWeight = 0;

  for (let i = 0; i < allDiffs.length; i++) {
    const weight = indexWeight(i);
    weightedSum += weight * allDiffs[i];
    totalWeight += weight;
  }

  if (totalWeight === 0) return 0;

  return Math.abs(weightedSum / totalWeight);
}

/** 各選手の直近の符号付き級差（新しい順）を集める */
function buildRecentSignedDiffs(
  playerMap: Map<string, MatchPlayer>,
  history: MatchRecord[],
): Map<string, number[]> {
  // 両選手が対象に含まれる対戦のみ偏り計算の対象とする（片方でも欠ける対戦はカウントもしない）
  const knownHistory = history.filter(
    (match) => playerMap.has(match.player1_id) && playerMap.has(match.player2_id),
  );

  // 対戦時点の級（player1_rank / player2_rank）を使い、級変更後も正確な偏りを計算する
  return accumulatePerPlayer<number[]>(
    knownHistory,
    BIAS_LOOKBACK,
    (store, selfId, opponentId, match) => {
      const selfRank = selfId === match.player1_id ? match.player1_rank : match.player2_rank;
      const opponentRank = selfId === match.player1_id ? match.player2_rank : match.player1_rank;
      if (!store.has(selfId)) store.set(selfId, []);
      store.get(selfId)!.push(calculateSignedRankDiff(selfRank, opponentRank));
    },
  );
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
  const playerMap = mapById(players);
  const recentSignedDiffs = buildRecentSignedDiffs(playerMap, history);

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
  if (isCoachRole(pref1)) penalty += COACH_BINDING_PENALTY;
  if (isCoachRole(pref2)) penalty += COACH_BINDING_PENALTY;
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
  if (!pref || isCoachRole(pref) || pref === 'rest') return 0;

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

  const playerMap = mapById(players);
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

/** 合計スコアの内訳（重みを掛ける前） */
export type ScoreComponents = {
  violations: number;
  binding: number;
  experience: number;
  bias: number;
  spectrum: number;
};

/** 1 組分のスコアの内訳．級差偏りは選手ごとに分けて持つ */
export type PairScore = Omit<ScoreComponents, 'bias'> & { bias1: number; bias2: number };

/** 内訳に重みを掛けて合計スコアにする */
export function combineScore(
  components: ScoreComponents,
  weights: SearchSettings['weights'],
): number {
  return (
    components.violations * weights.W1 +
    components.binding +
    components.experience * weights.W2 +
    components.bias * weights.W3 +
    components.spectrum * weights.W4
  );
}

/**
 * 1 組ずつ採点する関数を作る（履歴の集計を 1 回で済ませ，多くの組を速く採点する）
 * 全組の内訳を順に足して combineScore に渡すと，calculateTotalScore と同じ値になる
 */
export function createPairScorer(
  players: MatchPlayer[],
  history: MatchRecord[],
  { today, preferences }: { today: Date; preferences: PreferenceMap },
): (player1: MatchPlayer, player2: MatchPlayer) => PairScore {
  const recentOpponents = buildRecentOpponentMap(history);
  const matchCountMap = buildMatchCountMap(history, today);
  const recentSignedDiffs = buildRecentSignedDiffs(mapById(players), history);

  const calculateBias = (self: MatchPlayer, opponent: MatchPlayer) =>
    calculateWeightedDeviation(
      calculateSignedRankDiff(self.rank, opponent.rank),
      recentSignedDiffs.get(self.id) ?? [],
    );

  return (player1, player2) => {
    const pairs = [{ player1Id: player1.id, player2Id: player2.id }];
    const { bindingScore, spectrumScore } = calculatePreferenceScore(pairs, [player1, player2], preferences);
    return {
      violations: countConsecutiveViolations(pairs, recentOpponents),
      binding: bindingScore,
      experience: calculateExperienceScore(pairs, matchCountMap),
      bias1: calculateBias(player1, player2),
      bias2: calculateBias(player2, player1),
      spectrum: spectrumScore,
    };
  };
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

  return combineScore(
    {
      violations,
      binding: bindingScore,
      experience: experienceScore,
      bias: biasScore,
      spectrum: spectrumScore,
    },
    settings.weights,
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
  const playerMap = mapById(players);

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
