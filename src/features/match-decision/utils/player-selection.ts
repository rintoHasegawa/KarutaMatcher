/**
 * 2 回クリックでの操作（1 回目で選び，2 回目で相手を決める）の選択（純粋関数）．
 * 選択は自分の端末だけのもので，選手 ID で持つ（ペアの添字で持つと，他の人の操作で
 * ペアが増減したときに別の選手を指す）
 */

import type { MatchDecisionState, PlayerSelection } from '../hooks/use-match-decision';
import { findSlot, isUnmatched, type DraftAction } from './draft-actions';

/** 選択中の選手．休みの欄が空のまま選んだときは playerId が空文字になる */
export type LocalSelection = { source: PlayerSelection['source']; playerId: string };

/** クリックの結果．選択だけが変わるか，下書きへの操作になる（操作したら選択は消える） */
export type ClickResult = { selection: LocalSelection | null } | { action: DraftAction };

/**
 * 選択を今の状態での位置に直す．選んだ選手が他の人の操作で別の場所へ移った・固定されたときは選択なし
 */
export function resolveSelection(
  state: MatchDecisionState,
  selection: LocalSelection | null,
): PlayerSelection | null {
  if (!selection) return null;
  const { source, playerId } = selection;
  if (source === 'sidebar') return isUnmatched(state, playerId) ? { source, playerId } : null;
  if (source === 'rest') {
    return !state.restLocked && (state.restPlayer?.id ?? '') === playerId ? { source, playerId } : null;
  }
  const slot = findSlot(state.decidedPairs, playerId);
  if (!slot || state.lockedIndices.has(slot.pairIndex)) return null;
  return { source, playerId, pairIndex: slot.pairIndex, position: slot.position };
}

/** 未対戦の選手をクリックしたとき */
export function clickSidebarPlayer(selection: PlayerSelection | null, playerId: string): ClickResult {
  if (selection?.playerId === playerId) return { selection: null };
  switch (selection?.source) {
    case undefined:
      return { selection: { source: 'sidebar', playerId } };
    case 'sidebar':
      return { action: { type: 'createPair', playerIds: [selection.playerId, playerId] } };
    case 'rest':
      return { action: { type: 'assignRest', playerId } };
    case 'pair':
      return { action: { type: 'replacePlayer', outId: selection.playerId, inId: playerId } };
  }
}

/** ペアの選手をクリックしたとき */
export function clickPairPlayer(
  state: MatchDecisionState,
  selection: PlayerSelection | null,
  playerId: string,
): ClickResult {
  if (selection?.playerId === playerId) return { selection: null };
  switch (selection?.source) {
    case undefined:
      return { selection: { source: 'pair', playerId } };
    case 'sidebar':
      return { action: { type: 'replacePlayer', outId: playerId, inId: selection.playerId } };
    case 'rest':
      // 休みの欄が空のときは選手 ID が空文字
      return { action: { type: 'movePlayerToRest', playerId, restId: selection.playerId || null } };
    case 'pair': {
      const action = swapAction(state, selection.playerId, playerId);
      return action ? { action } : { selection: null };
    }
  }
}

/** 休みの欄をクリックしたとき */
export function clickRest(state: MatchDecisionState, selection: PlayerSelection | null): ClickResult {
  if (state.restLocked) return { selection };
  switch (selection?.source) {
    case undefined:
      return { selection: { source: 'rest', playerId: state.restPlayer?.id ?? '' } };
    case 'sidebar':
      return { action: { type: 'assignRest', playerId: selection.playerId } };
    case 'pair':
      return {
        action: { type: 'movePlayerToRest', playerId: selection.playerId, restId: state.restPlayer?.id ?? null },
      };
    case 'rest':
      return { selection: null };
  }
}

/** ペアの選手どうしの入れ替えの操作を作る（同じペアの 2 人なら左右の入れ替え） */
export function swapAction(state: MatchDecisionState, a: string, b: string): DraftAction | null {
  const slotA = findSlot(state.decidedPairs, a);
  const slotB = findSlot(state.decidedPairs, b);
  if (!slotA || !slotB) return null;
  if (slotA.pairIndex === slotB.pairIndex) {
    const { player1, player2 } = state.decidedPairs[slotA.pairIndex];
    return { type: 'setPairSides', p1: player2.id, p2: player1.id };
  }
  return { type: 'swapPlayers', a, b, partners: { a: slotA.partnerId, b: slotB.partnerId } };
}
