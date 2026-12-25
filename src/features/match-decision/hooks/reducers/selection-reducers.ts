/**
 * 選手の選択操作に関する状態更新（純粋関数）
 */

import type { PlayerSelection, MatchDecisionState } from '../use-match-decision';

import { findPlayerById, createPair, replacePairPlayer } from './pair-helpers';

/**
 * サイドバーの選手を休みに設定する（すでにペアに入っている選手は不可）。
 * 対象が見つからない／ペア内に存在する場合は選択解除のみを行う。
 */
function assignSidebarPlayerToRest(
  prev: MatchDecisionState,
  playerId: string,
): Partial<MatchDecisionState> {
  const newRestPlayer = findPlayerById(prev.allPlayers, playerId);
  if (!newRestPlayer) return { selection: null };
  const inPair = prev.decidedPairs.some(
    (p) => p.player1.id === newRestPlayer.id || p.player2.id === newRestPlayer.id,
  );
  if (inPair) return { selection: null };
  return { restPlayer: newRestPlayer, restLocked: false, selection: null };
}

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
    return assignSidebarPlayerToRest(prev, playerId);
  }

  // 前回がペア → ペアの選手をこのサイドバー選手で差し替え
  const sel = prev.selection;
  // ペアの削除・対戦決定では選択を消すが，選択が古いペアを指していても壊れないよう防御する
  if (sel.pairIndex < 0 || sel.pairIndex >= prev.decidedPairs.length) return { selection: null };
  const newPlayer = findPlayerById(prev.allPlayers, playerId);
  if (!newPlayer) return { selection: null };

  return {
    decidedPairs: replacePairPlayer(prev.decidedPairs, sel.pairIndex, sel.position, newPlayer),
    selection: null,
  };
}
