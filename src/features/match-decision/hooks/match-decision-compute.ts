import { DEFAULT_WEIGHTS } from '@/constants/match';

import type { SearchSettings, MatchRecord } from '../utils/types';
import { searchBestMatches } from '../utils/search';
import { filterHistoryByPeriod } from '../utils/history-filter';
import {
  selectRestPlayer as selectRestPlayerByScore,
  type RestRecord,
} from '../utils/rest-scoring';

import { rebuildLockedIndices } from './match-decision-reducers';

import type { MatchDecisionState } from './use-match-decision';

/** 対戦を決定する純粋計算 */
export function computeDecision(
  prev: MatchDecisionState,
  history: MatchRecord[],
  restHistory: RestRecord[],
): MatchDecisionState {
  const lockedPairs = prev.decidedPairs.filter((_, i) => prev.lockedIndices.has(i));
  const lockedPlayerIds = new Set(
    lockedPairs.flatMap((p) => [p.player1.id, p.player2.id]),
  );

  // 休みロック中なら維持、そうでなければ休みを解除して候補に含める
  const keepRest = prev.restLocked && prev.restPlayer;
  let restPlayer = keepRest ? prev.restPlayer : null;
  let restLocked = keepRest ? true : false;

  let participants = prev.allPlayers.filter(
    (p) =>
      prev.selectedIds.has(p.id) &&
      !lockedPlayerIds.has(p.id) &&
      p.id !== restPlayer?.id,
  );

  // 奇数なら休みスコアが最も低い選手を休みに選出
  if (participants.length % 2 !== 0 && participants.length > 0) {
    const selected = selectRestPlayerByScore(participants, restHistory, prev.preferences);
    if (selected) {
      restPlayer = selected;
      restLocked = false;
      participants = participants.filter((p) => p.id !== selected.id);
    }
  }

  if (participants.length < 2) {
    return { ...prev, decidedPairs: lockedPairs, lockedIndices: rebuildLockedIndices(lockedPairs.length), restPlayer, restLocked, error: null };
  }

  const filteredHistory = filterHistoryByPeriod(history, prev.referencePeriod);
  const settings: SearchSettings = {
    timeLimitMs: prev.searchTimeLimit,
    weights: { ...DEFAULT_WEIGHTS },
  };

  const proposal = searchBestMatches(participants, filteredHistory, {
    settings,
    excludePairing: prev.previousPairing ?? undefined,
    preferences: prev.preferences,
  });

  const newPreviousPairing = proposal.pairs.map((p) => ({
    player1Id: p.player1.id,
    player2Id: p.player2.id,
  }));

  const newPairs = [...lockedPairs, ...proposal.pairs];
  const newLocked = rebuildLockedIndices(lockedPairs.length);

  return { ...prev, decidedPairs: newPairs, lockedIndices: newLocked, restPlayer, restLocked, previousPairing: newPreviousPairing, error: null };
}
