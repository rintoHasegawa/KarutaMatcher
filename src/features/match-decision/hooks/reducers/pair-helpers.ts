/**
 * リデューサ間で共有する純粋なヘルパー関数群
 */

import type { MatchPlayer, MatchPair } from '../../utils/types';
import { calculateRankDiff } from '../../utils/scoring';

/** allPlayers から id で選手を検索する（見つからなければ undefined） */
export function findPlayerById(players: MatchPlayer[], id: string): MatchPlayer | undefined {
  return players.find((p) => p.id === id);
}

/** 0〜count-1 の Set を作る（固定ペアのインデックス再構築用） */
export function rebuildLockedIndices(count: number): Set<number> {
  const set = new Set<number>();
  for (let i = 0; i < count; i++) set.add(i);
  return set;
}

/** インデックス削除後に lockedIndices をずらす */
export function shiftLockedIndices(
  lockedIndices: Set<number>,
  removedIndex: number,
): Set<number> {
  const next = new Set<number>();
  for (const li of lockedIndices) {
    if (li < removedIndex) next.add(li);
    else if (li > removedIndex) next.add(li - 1);
  }
  return next;
}

/** 2 人の MatchPair を作成する */
export function createPair(player1: MatchPlayer, player2: MatchPlayer): MatchPair {
  return {
    player1,
    player2,
    rankDiff: calculateRankDiff(player1.rank, player2.rank),
    note: '',
  };
}

/** ペア配列の指定位置の選手を差し替え、級差を再計算する */
export function replacePairPlayer(
  pairs: MatchPair[],
  pairIndex: number,
  position: 'player1' | 'player2',
  newPlayer: MatchPlayer,
): MatchPair[] {
  const newPairs = [...pairs];
  const targetPair = { ...newPairs[pairIndex] };
  targetPair[position] = newPlayer;
  targetPair.rankDiff = calculateRankDiff(targetPair.player1.rank, targetPair.player2.rank);
  targetPair.note = '';
  newPairs[pairIndex] = targetPair;
  return newPairs;
}
