/**
 * use-match-decision の状態更新ロジック（純粋関数）
 * フックから切り出してテスタビリティを向上させる
 */

import type { MatchPlayer, MatchPair, MatchPreference } from '../utils/types';
import { calculateRankDiff } from '../utils/scoring';

import type { PlayerSelection, MatchDecisionState } from './use-match-decision';

// ── ヘルパー ──

/** allPlayers から id で選手を検索する（見つからなければ undefined） */
function findPlayerById(players: MatchPlayer[], id: string): MatchPlayer | undefined {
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

// ── 選択系 ──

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

// ── ペア管理系 ──

/** ペアを削除 */
export function handleRemovePair(
  prev: MatchDecisionState,
  index: number,
): Partial<MatchDecisionState> {
  return {
    decidedPairs: prev.decidedPairs.filter((_, i) => i !== index),
    lockedIndices: shiftLockedIndices(prev.lockedIndices, index),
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
  return { restPlayer: player, restLocked: false, decidedPairs, lockedIndices };
}

/** 休み選手のロック/解除をトグル */
export function handleToggleRestLock(
  prev: MatchDecisionState,
): Partial<MatchDecisionState> {
  return { restLocked: !prev.restLocked };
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

// ── ドラッグ系 ──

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

// ── 対戦希望系 ──

/** 選手の対戦希望を設定/解除 */
export function handleSetPreference(
  prev: MatchDecisionState,
  playerId: string,
  preference: MatchPreference | null,
): Partial<MatchDecisionState> {
  const next = new Map(prev.preferences);
  if (preference === null) {
    next.delete(playerId);
  } else {
    next.set(playerId, preference);
  }
  return { preferences: next };
}

/** 全対戦希望をクリア */
export function handleClearAllPreferences(): Partial<MatchDecisionState> {
  return { preferences: new Map() };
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
