/**
 * ペアの管理・ドラッグ操作に関する状態更新（純粋関数）
 */

import { calculateRankDiff } from '../../utils/scoring';

import type { MatchDecisionState } from '../use-match-decision';

import { findPlayerById, replacePairPlayer, shiftLockedIndices } from './pair-helpers';

/** ペアを削除 */
export function handleRemovePair(
  prev: MatchDecisionState,
  index: number,
): Partial<MatchDecisionState> {
  return {
    decidedPairs: prev.decidedPairs.filter((_, i) => i !== index),
    lockedIndices: shiftLockedIndices(prev.lockedIndices, index),
    // ペアの添字がずれるため，ペア内の選手を指す選択が別の選手を指さないよう消す
    selection: null,
  };
}

/** 全ペアを解除 */
export function handleClearAllPairs(): Partial<MatchDecisionState> {
  return {
    decidedPairs: [],
    lockedIndices: new Set<number>(),
    selection: null,
    restPlayer: null,
    restLocked: false,
  };
}

/** ペアの固定/解除をトグル */
export function handleToggleLock(
  prev: MatchDecisionState,
  index: number,
): Partial<MatchDecisionState> {
  const next = new Set(prev.lockedIndices);
  if (next.has(index)) {
    next.delete(index);
  } else {
    next.add(index);
  }
  return { lockedIndices: next };
}

/** ドラッグでペア内の選手を入れ替える */
export function handleSwapPlayers(
  prev: MatchDecisionState,
  pairIndex: number,
  position: 'player1' | 'player2',
  newPlayerId: string,
): Partial<MatchDecisionState> | null {
  if (pairIndex < 0 || pairIndex >= prev.decidedPairs.length) return null;

  const newPairs = [...prev.decidedPairs];
  const targetPair = { ...newPairs[pairIndex] };
  const newPlayer = findPlayerById(prev.allPlayers, newPlayerId);
  if (!newPlayer) return null;

  // 同一ペア内の入れ替え
  const oppositePosition = position === 'player1' ? 'player2' : 'player1';
  if (targetPair[oppositePosition].id === newPlayerId) {
    const temp = targetPair.player1;
    targetPair.player1 = targetPair.player2;
    targetPair.player2 = temp;
    newPairs[pairIndex] = targetPair;
    return { decidedPairs: newPairs };
  }

  const otherPairIndex = newPairs.findIndex(
    (p, i) =>
      i !== pairIndex &&
      (p.player1.id === newPlayerId || p.player2.id === newPlayerId),
  );

  const oldPlayer = targetPair[position];

  if (otherPairIndex >= 0) {
    const otherPair = { ...newPairs[otherPairIndex] };
    if (otherPair.player1.id === newPlayerId) {
      otherPair.player1 = oldPlayer;
    } else {
      otherPair.player2 = oldPlayer;
    }
    otherPair.rankDiff = calculateRankDiff(otherPair.player1.rank, otherPair.player2.rank);
    otherPair.note = '';
    newPairs[otherPairIndex] = otherPair;
  }

  targetPair[position] = newPlayer;
  targetPair.rankDiff = calculateRankDiff(targetPair.player1.rank, targetPair.player2.rank);
  targetPair.note = '';
  newPairs[pairIndex] = targetPair;

  return { decidedPairs: newPairs };
}

/** サイドバーの未対戦選手でペア内の選手を差し替える */
export function handleReplaceWithUnmatched(
  prev: MatchDecisionState,
  pairIndex: number,
  position: 'player1' | 'player2',
  unmatchedPlayerId: string,
): Partial<MatchDecisionState> | null {
  if (pairIndex < 0 || pairIndex >= prev.decidedPairs.length) return null;
  if (prev.lockedIndices.has(pairIndex)) return null;

  const newPlayer = findPlayerById(prev.allPlayers, unmatchedPlayerId);
  if (!newPlayer) return null;

  const isInPair = prev.decidedPairs.some(
    (p) => p.player1.id === unmatchedPlayerId || p.player2.id === unmatchedPlayerId,
  );
  if (isInPair) return null;

  return {
    decidedPairs: replacePairPlayer(prev.decidedPairs, pairIndex, position, newPlayer),
  };
}
