import { DEFAULT_WEIGHTS, DEFAULT_SEARCH_TIME_LIMIT_MS } from '@/constants/match';

import type {
  MatchPlayer,
  MatchRecord,
  MatchProposal,
  SearchSettings,
  FixedPair,
  PreferenceMap,
} from './types';
import { calculateTotalScore, buildMatchPairs } from './scoring';

/**
 * 参加者リストから全ペアリングの組み合わせを列挙する
 * 再帰的に最初の要素を固定し、残りから1人選んでペアにする方式
 * @param playerIds - ペアリング対象の選手IDリスト（偶数個）
 * @returns ペアリングの配列（各ペアリングは {player1Id, player2Id} の配列）
 */
export function generateAllPairings(
  playerIds: string[],
): { player1Id: string; player2Id: string }[][] {
  if (playerIds.length === 0) return [[]];
  if (playerIds.length === 2) {
    return [[{ player1Id: playerIds[0], player2Id: playerIds[1] }]];
  }

  const results: { player1Id: string; player2Id: string }[][] = [];
  const first = playerIds[0];
  const rest = playerIds.slice(1);

  for (let i = 0; i < rest.length; i++) {
    const partner = rest[i];
    const remaining = [...rest.slice(0, i), ...rest.slice(i + 1)];
    const subPairings = generateAllPairings(remaining);
    for (const sub of subPairings) {
      results.push([{ player1Id: first, player2Id: partner }, ...sub]);
    }
  }

  return results;
}

/**
 * 対戦の組み合わせを探索して最良の対戦案を返す
 * @param participants - 参加者リスト（休み選手を除いた偶数人数）
 * @param history - 参照期間内の対戦履歴（日付・試合番号の降順）
 * @param fixedPairs - 固定ペア
 * @param restPlayer - 休み選手（奇数人数時）
 * @param settings - 探索設定
 * @returns 最良の対戦案
 */
export function searchBestMatches(
  participants: MatchPlayer[],
  history: MatchRecord[],
  fixedPairs: FixedPair[] = [],
  restPlayer: MatchPlayer | null = null,
  settings: SearchSettings = {
    timeLimitMs: DEFAULT_SEARCH_TIME_LIMIT_MS,
    weights: { ...DEFAULT_WEIGHTS },
  },
  excludePairing?: { player1Id: string; player2Id: string }[],
  preferences: PreferenceMap = new Map(),
): MatchProposal {
  // 固定ペアの選手を除外して自動ペアリング対象を特定
  const fixedPlayerIds = new Set(
    fixedPairs.flatMap((fp) => [fp.player1Id, fp.player2Id]),
  );
  const autoPlayerIds = participants
    .filter((p) => !fixedPlayerIds.has(p.id))
    .map((p) => p.id);

  const fixedPairsList = fixedPairs.map((fp) => ({
    player1Id: fp.player1Id,
    player2Id: fp.player2Id,
  }));

  // 自動ペアリング対象が 0 人の場合は固定ペアのみ
  if (autoPlayerIds.length === 0) {
    const score = calculateTotalScore(fixedPairsList, participants, history, settings, new Date(), preferences);
    const pairs = buildMatchPairs(fixedPairsList, participants, history);
    return { pairs, score, restPlayer };
  }

  // 時間制限付きの探索
  const startTime = Date.now();
  let bestScore = Infinity;
  let bestPairing: { player1Id: string; player2Id: string }[] = [];

  const allPairings = generateAllPairings(autoPlayerIds);

  for (const pairing of allPairings) {
    // 時間制限チェック
    if (Date.now() - startTime > settings.timeLimitMs) break;

    const fullPairing = [...fixedPairsList, ...pairing];

    // 前回と完全一致する組み合わせを除外
    if (excludePairing && isPairingEqual(fullPairing, excludePairing)) continue;

    const score = calculateTotalScore(fullPairing, participants, history, settings, new Date(), preferences);

    if (score < bestScore) {
      bestScore = score;
      bestPairing = fullPairing;
    }
  }

  // 探索結果が見つからなかった場合（全パターンが時間切れ）はフォールバック
  if (bestPairing.length === 0 && allPairings.length > 0) {
    bestPairing = [...fixedPairsList, ...allPairings[0]];
    bestScore = calculateTotalScore(bestPairing, participants, history, settings, new Date(), preferences);
  }

  const pairs = buildMatchPairs(bestPairing, participants, history);
  return { pairs, score: bestScore, restPlayer };
}

/** 2つのペアリングが（順序無視で）完全一致するか判定 */
export function isPairingEqual(
  a: { player1Id: string; player2Id: string }[],
  b: { player1Id: string; player2Id: string }[],
): boolean {
  if (a.length !== b.length) return false;
  const normalize = (p: { player1Id: string; player2Id: string }) =>
    [p.player1Id, p.player2Id].sort().join(':');
  const setA = new Set(a.map(normalize));
  return b.every((p) => setA.has(normalize(p)));
}
