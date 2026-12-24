import {
  DEFAULT_WEIGHTS,
  DEFAULT_SEARCH_TIME_LIMIT_MS,
  EXHAUSTIVE_SEARCH_MAX_PLAYERS,
} from '@/constants/match';
import { mapById } from '@/utils/collection';

import type {
  FixedPair,
  MatchPlayer,
  MatchRecord,
  MatchProposal,
  PreferenceMap,
  SearchOptions,
} from './types';
import { searchExhaustively, searchLocally } from './pairing-search';
import type { IndexPair, PairingProblem } from './pairing-search';
import { buildMatchPairs, calculateTotalScore, createPairScorer, pairKey } from './scoring';

/**
 * 参加者リストから全ペアリングの組み合わせを列挙する
 * 再帰的に最初の要素を固定し、残りから1人選んでペアにする方式
 * 全部をメモリに持つので，人数が多いと使えない（探索では使わない．16 人で約 200 万通り）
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
 * 自動で組む人数が EXHAUSTIVE_SEARCH_MAX_PLAYERS 以下なら全部を調べ，超えるなら局所探索で良い案を探す
 * @param participants - 参加者リスト（休み選手を除いた偶数人数）
 * @param history - 参照期間内の対戦履歴（日付・試合番号の降順）
 * @param options.fixedPairs - 固定ペア
 * @param options.restPlayer - 休み選手（奇数人数時）
 * @param options.settings - 探索設定
 * @param options.random - 局所探索で使う乱数（テストで結果を固定するために差し替える）
 * @returns 最良の対戦案
 */
export function searchBestMatches(
  participants: MatchPlayer[],
  history: MatchRecord[],
  options: SearchOptions & { random?: () => number } = {},
): MatchProposal {
  // 採点の準備にかかる時間も制限時間に含める
  const startTime = Date.now();
  const {
    fixedPairs = [],
    restPlayer = null,
    settings = { timeLimitMs: DEFAULT_SEARCH_TIME_LIMIT_MS, weights: { ...DEFAULT_WEIGHTS } },
    excludePairing,
    preferences = new Map(),
    random = Math.random,
  } = options;
  // 固定ペアの選手を除外して自動ペアリング対象を特定
  const fixedPlayerIds = new Set(
    fixedPairs.flatMap((fp) => [fp.player1Id, fp.player2Id]),
  );
  const autoPlayers = participants.filter((p) => !fixedPlayerIds.has(p.id));

  const fixedPairsList = fixedPairs.map((fp) => ({
    player1Id: fp.player1Id,
    player2Id: fp.player2Id,
  }));

  // 自動ペアリング対象が 0 人の場合は固定ペアのみ
  if (autoPlayers.length === 0) {
    const score = calculateTotalScore(fixedPairsList, participants, history, { settings, preferences });
    const pairs = buildMatchPairs(fixedPairsList, participants, history);
    return { pairs, score, restPlayer };
  }

  // 奇数人数では全員を組にできないので，対戦案なしを返す
  if (autoPlayers.length % 2 !== 0) {
    return { pairs: [], score: Infinity, restPlayer };
  }

  const problem: PairingProblem = {
    playerCount: autoPlayers.length,
    ...scorePairs(autoPlayers, fixedPairsList, participants, history, preferences),
    weights: settings.weights,
    excludedPairs: excludePairing
      ? toExcludedIndexPairs(excludePairing, autoPlayers, fixedPairsList)
      : [],
    deadline: startTime + settings.timeLimitMs,
  };

  // 避ける組のほかに組み方が無いときは，避けずに組む
  const result =
    autoPlayers.length <= EXHAUSTIVE_SEARCH_MAX_PLAYERS
      ? (searchExhaustively(problem) ?? searchExhaustively({ ...problem, excludedPairs: [] })!)
      : searchLocally(problem, random);

  const bestPairing = [
    ...fixedPairsList,
    ...result.pairs.map(([i, j]) => ({
      player1Id: autoPlayers[i].id,
      player2Id: autoPlayers[j].id,
    })),
  ];
  const pairs = buildMatchPairs(bestPairing, participants, history);
  return { pairs, score: result.score, restPlayer };
}

/** 固定ペアと，自動で組む選手のありうる組（i < j）をすべて採点する */
function scorePairs(
  autoPlayers: MatchPlayer[],
  fixedPairs: FixedPair[],
  participants: MatchPlayer[],
  history: MatchRecord[],
  preferences: PreferenceMap,
): Pick<PairingProblem, 'pairScores' | 'fixedScores'> {
  const scorePair = createPairScorer(participants, history, { today: new Date(), preferences });
  const playerMap = mapById(participants);

  const pairScores: PairingProblem['pairScores'] = new Array(autoPlayers.length ** 2);
  for (let i = 0; i < autoPlayers.length; i++) {
    for (let j = i + 1; j < autoPlayers.length; j++) {
      pairScores[i * autoPlayers.length + j] = scorePair(autoPlayers[i], autoPlayers[j]);
    }
  }

  return {
    pairScores,
    fixedScores: fixedPairs.map((p) =>
      scorePair(playerMap.get(p.player1Id)!, playerMap.get(p.player2Id)!),
    ),
  };
}

/**
 * 避ける組を，自動で組む選手の添字の組に直す（固定ペアは必ず入るので除く）
 * 今の参加者・固定ペアでは同じ組になりえないとき（人数が違う等）は，避けるものが無いので空を返す
 */
function toExcludedIndexPairs(
  excludePairing: FixedPair[],
  autoPlayers: MatchPlayer[],
  fixedPairs: FixedPair[],
): IndexPair[] {
  if (excludePairing.length !== fixedPairs.length + autoPlayers.length / 2) return [];

  const indexById = new Map(autoPlayers.map((p, i) => [p.id, i]));
  const fixedKeys = new Set(fixedPairs.map((p) => pairKey(p.player1Id, p.player2Id)));
  const result: IndexPair[] = [];

  for (const { player1Id, player2Id } of excludePairing) {
    if (fixedKeys.has(pairKey(player1Id, player2Id))) continue;
    const i = indexById.get(player1Id);
    const j = indexById.get(player2Id);
    if (i === undefined || j === undefined) return [];
    result.push([Math.min(i, j), Math.max(i, j)]);
  }
  return result;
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
