/**
 * 選手の選択操作に関する状態更新（純粋関数）
 */

import { calculateRankDiff } from '../../utils/scoring';

import type { PlayerSelection, MatchDecisionState } from '../use-match-decision';

import { findPlayerById, createPair, replacePairPlayer, shiftLockedIndices } from './pair-helpers';

/** サイドバーの選手を選択したときの状態更新 */
export function handleSelectSidebarPlayer(
  prev: MatchDecisionState,
  playerId: string,
): Partial<MatchDecisionState> {
  // 同じ選手を再クリック → 選択解除
  if (prev.selection?.playerId === playerId) {
    return { selection: null };
  }

  const newSelection: PlayerSelection = { source: 'sidebar', playerId };

  // 前回の選択がない → 1人目選択
  if (!prev.selection) {
    return { selection: newSelection };
  }

  // 前回もサイドバー → 未対戦同士でペア作成
  if (prev.selection.source === 'sidebar') {
    const player1 = findPlayerById(prev.allPlayers, prev.selection!.playerId);
    const player2 = findPlayerById(prev.allPlayers, playerId);
    if (!player1 || !player2) return { selection: null };

    return {
      decidedPairs: [...prev.decidedPairs, createPair(player1, player2)],
      selection: null,
    };
  }

  // 前回が休み → サイドバー選手を休みに設定、旧休みは未対戦へ
  if (prev.selection.source === 'rest') {
    const newRestPlayer = findPlayerById(prev.allPlayers, playerId);
    if (!newRestPlayer) return { selection: null };
    const inPair = prev.decidedPairs.some(
      (p) => p.player1.id === playerId || p.player2.id === playerId,
    );
    if (inPair) return { selection: null };
    return { restPlayer: newRestPlayer, restLocked: false, selection: null };
  }

  // 前回がペア → ペアの選手をこのサイドバー選手で差し替え
  const sel = prev.selection;
  const newPlayer = findPlayerById(prev.allPlayers, playerId);
  if (!newPlayer) return { selection: null };

  return {
    decidedPairs: replacePairPlayer(prev.decidedPairs, sel.pairIndex, sel.position, newPlayer),
    selection: null,
  };
}

/** ペア内の選手を選択したときの状態更新 */
export function handleSelectPairPlayer(
  prev: MatchDecisionState,
  pairIndex: number,
  position: 'player1' | 'player2',
  playerId: string,
): Partial<MatchDecisionState> {
  // 同じ選手を再クリック → 選択解除
  if (
    prev.selection?.source === 'pair' &&
    prev.selection.pairIndex === pairIndex &&
    prev.selection.position === position
  ) {
    return { selection: null };
  }

  const newSelection: PlayerSelection = { source: 'pair', playerId, pairIndex, position };

  // 前回の選択がない → 1人目選択
  if (!prev.selection) {
    return { selection: newSelection };
  }

  // 前回がサイドバー → サイドバーの選手でペアの選手を差し替え
  if (prev.selection.source === 'sidebar') {
    const newPlayer = findPlayerById(prev.allPlayers, prev.selection!.playerId);
    if (!newPlayer) return { selection: null };

    return {
      decidedPairs: replacePairPlayer(prev.decidedPairs, pairIndex, position, newPlayer),
      selection: null,
    };
  }

  // 前回が休み → 休み選手とペアの選手を入れ替え
  if (prev.selection.source === 'rest') {
    if (prev.restLocked) return { selection: null };
    const displacedPlayer = prev.decidedPairs[pairIndex][position];
    if (prev.restPlayer) {
      const newPairs = replacePairPlayer(prev.decidedPairs, pairIndex, position, prev.restPlayer);
      return { decidedPairs: newPairs, restPlayer: displacedPlayer, restLocked: false, selection: null };
    }
    // 休みなし → ペアから除去して休みに設定
    const newPairs = prev.decidedPairs.filter((_, i) => i !== pairIndex);
    const newLocked = shiftLockedIndices(prev.lockedIndices, pairIndex);
    return { decidedPairs: newPairs, lockedIndices: newLocked, restPlayer: displacedPlayer, restLocked: false, selection: null };
  }

  // 前回もペア
  const sel = prev.selection;
  const newPairs = [...prev.decidedPairs];

  // 同一ペア内の入れ替え
  if (sel.pairIndex === pairIndex) {
    const targetPair = { ...newPairs[sel.pairIndex] };
    const temp = targetPair.player1;
    targetPair.player1 = targetPair.player2;
    targetPair.player2 = temp;
    newPairs[sel.pairIndex] = targetPair;
    return { decidedPairs: newPairs, selection: null };
  }

  // 異なるペア間の入れ替え
  const targetPair = { ...newPairs[sel.pairIndex] };
  const otherPair = { ...newPairs[pairIndex] };
  const oldPlayer = targetPair[sel.position];
  const newPlayer = otherPair[position];

  targetPair[sel.position] = newPlayer;
  targetPair.rankDiff = calculateRankDiff(targetPair.player1.rank, targetPair.player2.rank);
  targetPair.note = '';

  otherPair[position] = oldPlayer;
  otherPair.rankDiff = calculateRankDiff(otherPair.player1.rank, otherPair.player2.rank);
  otherPair.note = '';

  newPairs[sel.pairIndex] = targetPair;
  newPairs[pairIndex] = otherPair;
  return { decidedPairs: newPairs, selection: null };
}

/** 休みカードをクリックしたときの状態更新 */
export function handleSelectRestPlayer(
  prev: MatchDecisionState,
): Partial<MatchDecisionState> | null {
  if (prev.restLocked) return null;

  // 同じ選手を再クリック → 選択解除
  if (prev.selection?.source === 'rest') {
    return { selection: null };
  }

  // 前回がサイドバー → サイドバー選手を休みに（休み未設定でもOK）
  if (prev.selection?.source === 'sidebar') {
    const newRestPlayer = findPlayerById(prev.allPlayers, prev.selection!.playerId);
    if (!newRestPlayer) return { selection: null };
    const inPair = prev.decidedPairs.some(
      (p) => p.player1.id === newRestPlayer.id || p.player2.id === newRestPlayer.id,
    );
    if (inPair) return { selection: null };
    return { restPlayer: newRestPlayer, restLocked: false, selection: null };
  }

  // 前回がペア → ペアの選手と休みを入れ替え（休み未設定なら選手を休みに移動）
  if (prev.selection?.source === 'pair') {
    const { pairIndex, position } = prev.selection;
    if (pairIndex < 0 || pairIndex >= prev.decidedPairs.length) return { selection: null };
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

  // 選択なし → 休み選手（または空の休みレーン）を選択状態に
  if (!prev.selection) {
    return { selection: { source: 'rest', playerId: prev.restPlayer?.id ?? '' } };
  }

  return { selection: null };
}
