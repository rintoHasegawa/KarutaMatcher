/**
 * 休み選手に関する状態更新（純粋関数）
 */

import type { MatchPlayer } from '../../utils/types';

import type { MatchDecisionState } from '../use-match-decision';

import { findPlayerById, replacePairPlayer, shiftLockedIndices } from './pair-helpers';

/** 休み選手を設定 */
export function handleSetRestPlayer(
  prev: MatchDecisionState,
  player: MatchPlayer | null,
): Partial<MatchDecisionState> {
  let { decidedPairs, lockedIndices } = prev;
  if (player) {
    const removeIndex = decidedPairs.findIndex(
      (p) => p.player1.id === player.id || p.player2.id === player.id,
    );
    if (removeIndex >= 0) {
      decidedPairs = decidedPairs.filter((_, i) => i !== removeIndex);
      lockedIndices = shiftLockedIndices(lockedIndices, removeIndex);
    }
  }
  // ペアの添字や休み・未対戦の顔ぶれが変わるため，古い選択は消す
  return { restPlayer: player, restLocked: false, decidedPairs, lockedIndices, selection: null };
}

/** 休み選手のロック/解除をトグル */
export function handleToggleRestLock(
  prev: MatchDecisionState,
): Partial<MatchDecisionState> {
  return { restLocked: !prev.restLocked };
}

/** 休み選手とペア内の選手を入れ替え（休みが空ならペアから除去して休みに設定） */
export function handleSwapWithRest(
  prev: MatchDecisionState,
  pairIndex: number,
  position: 'player1' | 'player2',
): Partial<MatchDecisionState> | null {
  if (prev.restLocked) return null;
  if (pairIndex < 0 || pairIndex >= prev.decidedPairs.length) return null;

  const displacedPlayer = prev.decidedPairs[pairIndex][position];

  if (prev.restPlayer) {
    // 休みあり → 入れ替え
    const newPairs = replacePairPlayer(prev.decidedPairs, pairIndex, position, prev.restPlayer);
    return { decidedPairs: newPairs, restPlayer: displacedPlayer, restLocked: false, selection: null };
  }

  // 休みなし → ペアから除去して休みに設定
  const newPairs = prev.decidedPairs.filter((_, i) => i !== pairIndex);
  const newLocked = shiftLockedIndices(prev.lockedIndices, pairIndex);
  return { decidedPairs: newPairs, lockedIndices: newLocked, restPlayer: displacedPlayer, restLocked: false, selection: null };
}

/** サイドバー選手を休みに設定（旧休みは自動的に未対戦へ） */
export function handleReplaceRestFromSidebar(
  prev: MatchDecisionState,
  sidebarPlayerId: string,
): Partial<MatchDecisionState> | null {
  if (prev.restLocked) return null;
  const player = findPlayerById(prev.allPlayers, sidebarPlayerId);
  if (!player) return null;
  // ペアに含まれている選手は対象外
  const inPair = prev.decidedPairs.some(
    (p) => p.player1.id === sidebarPlayerId || p.player2.id === sidebarPlayerId,
  );
  if (inPair) return null;
  return { restPlayer: player, restLocked: false, selection: null };
}
