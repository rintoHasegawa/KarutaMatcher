'use client';

import { useState, useCallback, useMemo, useEffect } from 'react';

import { useNextMatchNo } from '@/features/match-history/hooks/use-next-match-no';

import {
  DEFAULT_WEIGHTS,
  DEFAULT_SEARCH_TIME_LIMIT_MS,
  REFERENCE_PERIOD_TYPES,
} from '@/constants/match';

import type {
  MatchPlayer,
  MatchPair,
  MatchPreference,
  PreferenceMap,
  ReferencePeriod,
  SearchSettings,
} from '../utils/types';
import { mapById } from '@/utils/collection';

import { searchBestMatches } from '../utils/search';
import { calculateRankDiff } from '../utils/scoring';
import { filterHistoryByPeriod } from '../utils/history-filter';
import { selectRestPlayer as selectRestPlayerByScore } from '../utils/rest-scoring';
import type { RestRecord } from '../utils/rest-scoring';
import type { MatchRecord } from '../utils/types';

import {
  rebuildLockedIndices,
  handleSelectSidebarPlayer,
  handleSelectPairPlayer,
  handleRemovePair,
  handleToggleLock,
  handleSetRestPlayer,
  handleToggleRestLock,
  handleSwapPlayers,
  handleReplaceWithUnmatched,
  handleSwapWithRest,
  handleReplaceRestFromSidebar,
  handleSelectRestPlayer,
  handleClearAllPairs,
  handleSetPreference,
  handleClearAllPreferences,
} from './match-decision-reducers';

/** 選択中の選手の位置 */
export type PlayerSelection =
  | { source: 'sidebar'; playerId: string }
  | { source: 'pair'; playerId: string; pairIndex: number; position: 'player1' | 'player2' }
  | { source: 'rest'; playerId: string };

export type MatchDecisionState = {
  allPlayers: MatchPlayer[];
  selectedIds: Set<string>;
  decidedPairs: MatchPair[];
  lockedIndices: Set<number>;
  selection: PlayerSelection | null;
  restPlayer: MatchPlayer | null;
  restLocked: boolean;
  referencePeriod: ReferencePeriod;
  searchTimeLimit: number;
  preferences: PreferenceMap;
  saving: boolean;
  error: string | null;
  previousPairing: { player1Id: string; player2Id: string }[] | null;
};

const SESSION_KEY = 'matchDecisionState';

/** sessionStorage に保存する形式（IDベース） */
type SerializedState = {
  pairs: { player1Id: string; player2Id: string; note: string }[];
  lockedIndices: number[];
  restPlayerId: string | null;
  restLocked: boolean;
  referencePeriod: ReferencePeriod;
  searchTimeLimit: number;
  preferences?: Record<string, MatchPreference>;
};

type PersistedDecisionState = Pick<
  MatchDecisionState,
  | 'decidedPairs'
  | 'lockedIndices'
  | 'restPlayer'
  | 'restLocked'
  | 'referencePeriod'
  | 'searchTimeLimit'
  | 'preferences'
>;

function saveToSession(state: PersistedDecisionState): void {
  const data: SerializedState = {
    pairs: state.decidedPairs.map((p) => ({
      player1Id: p.player1.id,
      player2Id: p.player2.id,
      note: p.note,
    })),
    lockedIndices: [...state.lockedIndices],
    restPlayerId: state.restPlayer?.id ?? null,
    restLocked: state.restLocked,
    referencePeriod: state.referencePeriod,
    searchTimeLimit: state.searchTimeLimit,
    preferences: Object.fromEntries(state.preferences),
  };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
}

function loadFromSession(): SerializedState | null {
  if (typeof window === 'undefined') return null;
  const stored = sessionStorage.getItem(SESSION_KEY);
  if (!stored) return null;
  try {
    return JSON.parse(stored) as SerializedState;
  } catch {
    return null;
  }
}

/** 対戦決定の状態管理フック */
export function useMatchDecision(
  allPlayers: MatchPlayer[],
  history: MatchRecord[],
  restHistory: RestRecord[],
  initialSelectedIds?: Set<string>,
) {
  const today = useMemo(() => new Date().toISOString().split('T')[0], []);
  const nextMatchNo = useNextMatchNo(today);

  const [state, setState] = useState<MatchDecisionState>(() => {
    const selectedIds = initialSelectedIds ?? new Set<string>();
    const base: MatchDecisionState = {
      allPlayers,
      selectedIds,
      decidedPairs: [],
      lockedIndices: new Set<number>(),
      selection: null,
      restPlayer: null,
      restLocked: false,
      referencePeriod: { type: REFERENCE_PERIOD_TYPES.ALL },
      searchTimeLimit: DEFAULT_SEARCH_TIME_LIMIT_MS,
      preferences: new Map(),
      saving: false,
      error: null,
      previousPairing: null,
    };

    // sessionStorage から復元
    const saved = loadFromSession();
    if (!saved) return base;

    const playerMap = mapById(allPlayers);

    // ペアを復元（両選手が参加者に含まれる場合のみ）
    const restoredPairs: MatchPair[] = [];
    const restoredLocked = new Set<number>();
    const savedLockedSet = new Set(saved.lockedIndices);

    for (let i = 0; i < saved.pairs.length; i++) {
      const sp = saved.pairs[i];
      const p1 = playerMap.get(sp.player1Id);
      const p2 = playerMap.get(sp.player2Id);
      if (p1 && p2 && selectedIds.has(p1.id) && selectedIds.has(p2.id)) {
        const newIndex = restoredPairs.length;
        restoredPairs.push({
          player1: p1,
          player2: p2,
          rankDiff: calculateRankDiff(p1.rank, p2.rank),
          note: sp.note,
        });
        if (savedLockedSet.has(i)) restoredLocked.add(newIndex);
      }
    }

    // 休み選手を復元
    const restPlayer = saved.restPlayerId
      ? (playerMap.get(saved.restPlayerId) ?? null)
      : null;
    const isOddCount = selectedIds.size % 2 !== 0;
    const validRest = isOddCount && restPlayer && selectedIds.has(restPlayer.id) ? restPlayer : null;

    const restoredPreferences: PreferenceMap = new Map(
      Object.entries(saved.preferences ?? {}) as [string, MatchPreference][],
    );

    return {
      ...base,
      decidedPairs: restoredPairs,
      lockedIndices: restoredLocked,
      restPlayer: validRest,
      restLocked: validRest ? (saved.restLocked ?? false) : false,
      referencePeriod: saved.referencePeriod,
      searchTimeLimit: saved.searchTimeLimit,
      preferences: restoredPreferences,
    };
  });

  // 状態変更時に sessionStorage に保存
  useEffect(() => {
    saveToSession({
      decidedPairs: state.decidedPairs,
      lockedIndices: state.lockedIndices,
      restPlayer: state.restPlayer,
      restLocked: state.restLocked,
      referencePeriod: state.referencePeriod,
      searchTimeLimit: state.searchTimeLimit,
      preferences: state.preferences,
    });
  }, [
    state.decidedPairs,
    state.lockedIndices,
    state.restPlayer,
    state.restLocked,
    state.referencePeriod,
    state.searchTimeLimit,
    state.preferences,
  ]);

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

  const clearAllPairs = useCallback(() => {
    setState((prev) => ({ ...prev, ...handleClearAllPairs() }));
  }, []);

  const toggleLock = useCallback((index: number) => {
    setState((prev) => ({ ...prev, ...handleToggleLock(prev, index) }));
  }, []);

  const setRestPlayer = useCallback((player: MatchPlayer | null) => {
    setState((prev) => ({ ...prev, ...handleSetRestPlayer(prev, player) }));
  }, []);

  const toggleRestLock = useCallback(() => {
    setState((prev) => ({ ...prev, ...handleToggleRestLock(prev) }));
  }, []);

  const selectRestPlayer = useCallback(() => {
    setState((prev) => {
      const update = handleSelectRestPlayer(prev);
      return update ? { ...prev, ...update } : prev;
    });
  }, []);


  const swapWithRest = useCallback(
    (pairIndex: number, position: 'player1' | 'player2') => {
      setState((prev) => {
        const update = handleSwapWithRest(prev, pairIndex, position);
        return update ? { ...prev, ...update } : prev;
      });
    },
    [],
  );

  const replaceRestFromSidebar = useCallback(
    (sidebarPlayerId: string) => {
      setState((prev) => {
        const update = handleReplaceRestFromSidebar(prev, sidebarPlayerId);
        return update ? { ...prev, ...update } : prev;
      });
    },
    [],
  );

  const setReferencePeriod = useCallback((period: ReferencePeriod) => {
    setState((prev) => ({ ...prev, referencePeriod: period }));
  }, []);

  const setSearchTimeLimit = useCallback((ms: number) => {
    setState((prev) => ({ ...prev, searchTimeLimit: ms }));
  }, []);

  // ── 対戦希望系 ──

  const setPreference = useCallback((playerId: string, preference: MatchPreference | null) => {
    setState((prev) => ({ ...prev, ...handleSetPreference(prev, playerId, preference) }));
  }, []);

  const clearAllPreferences = useCallback(() => {
    setState((prev) => ({ ...prev, ...handleClearAllPreferences() }));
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
    });
  }, [history, restHistory]);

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
        player1Rank: pair.player1.rank,
        player2Rank: pair.player2.rank,
        note: pair.note,
      }));

      const res = await fetch('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: today, matchNo, pairs: pairsPayload, restPlayerId: state.restPlayer?.id ?? null }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || '保存に失敗しました');
      }

      sessionStorage.removeItem(SESSION_KEY);
      setState((prev) => ({
        ...prev,
        saving: false,
        decidedPairs: [],
        lockedIndices: new Set<number>(),
        restPlayer: null,
        restLocked: false,
        preferences: new Map(),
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
    today,
    nextMatchNo,
    selectedPlayers,
    unmatchedPlayers,
    isOdd,
    reshuffleCount,
    selectSidebarPlayer,
    selectPairPlayer,
    clearSelection,
    removePair,
    clearAllPairs,
    toggleLock,
    setRestPlayer,
    toggleRestLock,
    selectRestPlayer,
    swapWithRest,
    replaceRestFromSidebar,
    setReferencePeriod,
    setSearchTimeLimit,
    setPreference,
    clearAllPreferences,
    decideMatches,
    swapPlayers,
    replaceWithUnmatched,
    saveMatches,
  };
}
