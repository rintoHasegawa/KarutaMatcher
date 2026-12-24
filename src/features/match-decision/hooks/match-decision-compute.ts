import { DEFAULT_SEARCH_TIME_LIMIT_MS, DEFAULT_WEIGHTS } from '@/constants/match';

import type { SearchSettings, MatchRecord } from '../utils/types';
import { searchBestMatches } from '../utils/search';
import { filterHistoryByPeriod } from '../utils/history-filter';
import {
  selectRestPlayer as selectRestPlayerByScore,
  type RestRecord,
} from '../utils/rest-scoring';

import { rebuildLockedIndices } from './match-decision-reducers';

import type { HistoryLoad } from './use-decision-history';
import type { MatchDecisionState } from './use-match-decision';

/**
 * 「対戦を決める」を実行できる状態か（ボタンを押せるかと，履歴を取り直した後に計算してよいかの両方に使う）
 * @param reshuffleCount - 組み直しの対象（固定したペアと休みを除く参加者）の人数
 * @param unmatchedCount - 未対戦の人数
 */
export function canDecideMatches({
  historyLoad,
  saving,
  reshuffleCount,
  unmatchedCount,
}: {
  historyLoad?: HistoryLoad;
  saving: boolean;
  reshuffleCount: number;
  unmatchedCount: number;
}): boolean {
  const isHistoryReady = historyLoad ? historyLoad.ready && !historyLoad.outdated : true;
  // 保存中に決めた組は，保存が終わった後の下書き（次の試合）に入る．保存中の試合を含まない履歴で決めさせない
  return isHistoryReady && !saving && reshuffleCount >= 2 && (reshuffleCount >= 4 || unmatchedCount > 0);
}

/**
 * 対戦を決定する純粋計算
 * @param timeLimitMs - 探索時間の上限（ミリ秒）
 */
export function computeDecision(
  prev: MatchDecisionState,
  history: MatchRecord[],
  restHistory: RestRecord[],
  timeLimitMs: number = DEFAULT_SEARCH_TIME_LIMIT_MS,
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

  // 奇数なら休みスコアが最も低い選手を外す
  if (participants.length % 2 !== 0 && participants.length > 0) {
    const selected = selectRestPlayerByScore(participants, restHistory, prev.preferences);
    if (selected) {
      // 休みを固定しているときは固定した休みを上書きしない．外した 1 人は未対戦に残し，
      // 確定ボタンの「残り N 名」で利用者に気づかせる
      if (!keepRest) {
        restPlayer = selected;
        restLocked = false;
      }
      participants = participants.filter((p) => p.id !== selected.id);
    }
  }

  // 組み直しでペアの添字が変わるため，古いペアを指す選択が残らないよう消す
  if (participants.length < 2) {
    return { ...prev, decidedPairs: lockedPairs, lockedIndices: rebuildLockedIndices(lockedPairs.length), restPlayer, restLocked, selection: null, error: null };
  }

  const filteredHistory = filterHistoryByPeriod(history, prev.referencePeriod);
  const settings: SearchSettings = {
    timeLimitMs,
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

  return { ...prev, decidedPairs: newPairs, lockedIndices: newLocked, restPlayer, restLocked, previousPairing: newPreviousPairing, selection: null, error: null };
}
