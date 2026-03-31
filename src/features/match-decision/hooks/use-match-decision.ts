'use client';

import { useState, useCallback, useMemo } from 'react';

import {
  DEFAULT_WEIGHTS,
  DEFAULT_SEARCH_TIME_LIMIT_MS,
  REFERENCE_PERIOD_TYPES,
} from '@/constants/match';

import type {
  MatchPlayer,
  MatchPair,
  ReferencePeriod,
  SearchSettings,
} from '../utils/types';
import { searchBestMatches } from '../utils/search';
import { filterHistoryByPeriod } from '../utils/history-filter';
import type { MatchRecord } from '../utils/types';

import {
  rebuildLockedIndices,
  handleSelectSidebarPlayer,
  handleSelectPairPlayer,
  handleRemovePair,
  handleToggleLock,
  handleSetRestPlayer,
  handleSwapPlayers,
  handleReplaceWithUnmatched,
} from './match-decision-reducers';

/** 選択中の選手の位置 */
export type PlayerSelection =
  | { source: 'sidebar'; playerId: string }
  | { source: 'pair'; playerId: string; pairIndex: number; position: 'player1' | 'player2' };

export type MatchDecisionState = {
  allPlayers: MatchPlayer[];
  selectedIds: Set<string>;
  decidedPairs: MatchPair[];
  lockedIndices: Set<number>;
  selection: PlayerSelection | null;
  restPlayer: MatchPlayer | null;
  referencePeriod: ReferencePeriod;
  searchTimeLimit: number;
  saving: boolean;
  error: string | null;
  previousPairing: { player1Id: string; player2Id: string }[] | null;
};

/** 対戦決定の状態管理フック */
export function useMatchDecision(
  allPlayers: MatchPlayer[],
  history: MatchRecord[],
  initialSelectedIds?: Set<string>,
) {
  const [state, setState] = useState<MatchDecisionState>({
    allPlayers,
    selectedIds: initialSelectedIds ?? new Set<string>(),
    decidedPairs: [],
    lockedIndices: new Set<number>(),
    selection: null,
    restPlayer: null,
    referencePeriod: { type: REFERENCE_PERIOD_TYPES.ALL },
    searchTimeLimit: DEFAULT_SEARCH_TIME_LIMIT_MS,
    saving: false,
    error: null,
    previousPairing: null,
  });

  const selectedPlayers = allPlayers.filter((p) => state.selectedIds.has(p.id));

  const pairedPlayerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const pair of state.decidedPairs) {
      ids.add(pair.player1.id);
      ids.add(pair.player2.id);
    }
    return ids;
  }, [state.decidedPairs]);

  const unmatchedPlayers = useMemo(() => {
    return selectedPlayers.filter(
      (p) => !pairedPlayerIds.has(p.id) && p.id !== state.restPlayer?.id,
    );
  }, [selectedPlayers, pairedPlayerIds, state.restPlayer]);

  const isOdd = selectedPlayers.length % 2 !== 0;
  const needsRestPlayer = isOdd && !state.restPlayer;

  const reshuffleCount = useMemo(() => {
    const lockedPlayerIds = new Set<string>();
    state.decidedPairs.forEach((pair, i) => {
      if (state.lockedIndices.has(i)) {
        lockedPlayerIds.add(pair.player1.id);
        lockedPlayerIds.add(pair.player2.id);
      }
    });
    return selectedPlayers.filter(
      (p) => !lockedPlayerIds.has(p.id) && p.id !== state.restPlayer?.id,
    ).length;
  }, [selectedPlayers, state.decidedPairs, state.lockedIndices, state.restPlayer]);

  // ── 選択系 ──

  const selectSidebarPlayer = useCallback((playerId: string) => {
    setState((prev) => ({ ...prev, ...handleSelectSidebarPlayer(prev, playerId) }));
  }, []);

  const selectPairPlayer = useCallback(
    (pairIndex: number, position: 'player1' | 'player2', playerId: string) => {
      setState((prev) => ({ ...prev, ...handleSelectPairPlayer(prev, pairIndex, position, playerId) }));
    },
    [],
  );

  const clearSelection = useCallback(() => {
    setState((prev) => ({ ...prev, selection: null }));
  }, []);

  // ── ペア管理系 ──

  const removePair = useCallback((index: number) => {
    setState((prev) => ({ ...prev, ...handleRemovePair(prev, index) }));
  }, []);

  const toggleLock = useCallback((index: number) => {
    setState((prev) => ({ ...prev, ...handleToggleLock(prev, index) }));
  }, []);

  const setRestPlayer = useCallback((player: MatchPlayer | null) => {
    setState((prev) => ({ ...prev, ...handleSetRestPlayer(prev, player) }));
  }, []);

  const setReferencePeriod = useCallback((period: ReferencePeriod) => {
    setState((prev) => ({ ...prev, referencePeriod: period }));
  }, []);

  const setSearchTimeLimit = useCallback((ms: number) => {
    setState((prev) => ({ ...prev, searchTimeLimit: ms }));
  }, []);

  // ── ドラッグ系 ──

  const swapPlayers = useCallback(
    (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => {
      setState((prev) => {
        const update = handleSwapPlayers(prev, pairIndex, position, newPlayerId);
        return update ? { ...prev, ...update } : prev;
      });
    },
    [],
  );

  const replaceWithUnmatched = useCallback(
    (pairIndex: number, position: 'player1' | 'player2', unmatchedPlayerId: string) => {
      setState((prev) => {
        const update = handleReplaceWithUnmatched(prev, pairIndex, position, unmatchedPlayerId);
        return update ? { ...prev, ...update } : prev;
      });
    },
    [],
  );

  // ── アルゴリズム ──

  const decideMatches = useCallback(() => {
    setState((prev) => {
      const lockedPairs = prev.decidedPairs.filter((_, i) => prev.lockedIndices.has(i));
      const lockedPlayerIds = new Set(
        lockedPairs.flatMap((p) => [p.player1.id, p.player2.id]),
      );

      const participants = prev.allPlayers.filter(
        (p) =>
          prev.selectedIds.has(p.id) &&
          !lockedPlayerIds.has(p.id) &&
          p.id !== prev.restPlayer?.id,
      );

      if (participants.length < 2) {
        return { ...prev, decidedPairs: lockedPairs, lockedIndices: rebuildLockedIndices(lockedPairs.length), error: null };
      }

      if (participants.length % 2 !== 0) {
        return { ...prev, error: '残りの参加者が奇数です。休み選手を選択してください' };
      }

      const filteredHistory = filterHistoryByPeriod(history, prev.referencePeriod);
      const settings: SearchSettings = {
        timeLimitMs: prev.searchTimeLimit,
        weights: { ...DEFAULT_WEIGHTS },
      };

      const proposal = searchBestMatches(
        participants,
        filteredHistory,
        [],
        null,
        settings,
        prev.previousPairing ?? undefined,
      );

      const newPreviousPairing = proposal.pairs.map((p) => ({
        player1Id: p.player1.id,
        player2Id: p.player2.id,
      }));

      const newPairs = [...lockedPairs, ...proposal.pairs];
      const newLocked = rebuildLockedIndices(lockedPairs.length);

      return { ...prev, decidedPairs: newPairs, lockedIndices: newLocked, previousPairing: newPreviousPairing, error: null };
    });
  }, [history]);

  // ── 保存 ──

  const saveMatches = useCallback(async () => {
    setState((prev) => ({ ...prev, saving: true, error: null }));

    try {
      const pairs = state.decidedPairs;
      if (pairs.length === 0) {
        setState((prev) => ({ ...prev, saving: false, error: '対戦ペアがありません' }));
        return false;
      }

      const today = new Date().toISOString().split('T')[0];

      const nextRes = await fetch(`/api/matches/next-match-no?date=${today}`);
      if (!nextRes.ok) {
        const errData = await nextRes.json().catch(() => ({}));
        throw new Error(errData.error || '試合番号の取得に失敗しました');
      }
      const { matchNo } = await nextRes.json();

      const pairsPayload = pairs.map((pair) => ({
        player1Id: pair.player1.id,
        player2Id: pair.player2.id,
        note: pair.note,
      }));

      const res = await fetch('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: today, matchNo, pairs: pairsPayload }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || '保存に失敗しました');
      }

      setState((prev) => ({
        ...prev,
        saving: false,
        decidedPairs: [],
        lockedIndices: new Set<number>(),
      }));
      return true;
    } catch (err) {
      const message =
        err instanceof TypeError
          ? 'サーバーに接続できませんでした。ページを再読み込みしてください'
          : err instanceof Error
            ? err.message
            : '不明なエラー';
      setState((prev) => ({
        ...prev,
        saving: false,
        error: message,
      }));
      return false;
    }
  }, [state]);

  return {
    ...state,
    selectedPlayers,
    unmatchedPlayers,
    isOdd,
    needsRestPlayer,
    reshuffleCount,
    selectSidebarPlayer,
    selectPairPlayer,
    clearSelection,
    removePair,
    toggleLock,
    setRestPlayer,
    setReferencePeriod,
    setSearchTimeLimit,
    decideMatches,
    swapPlayers,
    replaceWithUnmatched,
    saveMatches,
  };
}
