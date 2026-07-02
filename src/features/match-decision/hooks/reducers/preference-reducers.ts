/**
 * 対戦希望に関する状態更新（純粋関数）
 */

import type { MatchPreference } from '../../utils/types';

import type { MatchDecisionState } from '../use-match-decision';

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
