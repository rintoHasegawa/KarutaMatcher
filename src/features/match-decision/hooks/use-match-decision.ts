'use client';

import { useState, useCallback, useMemo, useEffect } from 'react';

import { apiFetch } from '@/lib/api/client';
import { MATCH_DATE_MESSAGES } from '@/constants/messages';
import { useNextMatchNo } from '@/features/match-history/hooks/use-next-match-no';
import { useLocalToday } from '@/hooks/use-local-today';
import { localToday } from '@/utils/local-date';

import type {
  MatchPlayer,
  MatchPair,
  MatchPreference,
  PreferenceMap,
  ReferencePeriod,
  TeamGroup,
} from '../utils/types';

import type { RestRecord } from '../utils/rest-scoring';
import type { MatchRecord } from '../utils/types';

import { SESSION_KEY, saveToSession, buildInitialState } from './match-decision-session';
import { computeDecision } from './match-decision-compute';

import {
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
  handleCreateTeamGroup,
  handleDissolveTeamGroup,
  handleSwapPairSides,
  handleAddPairsToTeamGroup,
  handleRemovePairFromTeamGroup,
  activeTeamGroups,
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
  /**
   * まとめた団体戦（ペアが無くなった団体戦が残ることがあるため，使うときは activeTeamGroups で絞る）．
   * 団体戦を作るまでは未設定でよい
   */
  teamGroups?: TeamGroup[];
};

/** 対戦決定の状態管理フック */
export function useMatchDecision(
  allPlayers: MatchPlayer[],
  history: MatchRecord[],
  restHistory: RestRecord[],
  initialSelectedIds?: Set<string>,
) {
  // 表示（バナーの日付・試合番号）と保存に使う日付．サーバー描画中は null（未確定）で，
  // 開いたまま日をまたいだら自動で新しい日付に変わる
  const today = useLocalToday();
  const { nextMatchNo, error: matchNoError, refresh: refreshNextMatchNo } = useNextMatchNo(today);

  const [state, setState] = useState<MatchDecisionState>(() =>
    buildInitialState(allPlayers, initialSelectedIds),
  );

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
      teamGroups: state.teamGroups,
    });
  }, [
    state.decidedPairs,
    state.lockedIndices,
    state.restPlayer,
    state.restLocked,
    state.referencePeriod,
    state.searchTimeLimit,
    state.preferences,
    state.teamGroups,
  ]);

  const teamGroups = useMemo(
    () => activeTeamGroups(state.teamGroups ?? [], state.decidedPairs),
    [state.teamGroups, state.decidedPairs],
  );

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

  // ── 団体戦 ──

  const createTeamGroup = useCallback(
    (pairIndices: number[], team1Name: string, team2Name: string) => {
      const group: TeamGroup = { id: crypto.randomUUID(), team1Name, team2Name };
      setState((prev) => {
        const update = handleCreateTeamGroup(prev, pairIndices, group);
        return update ? { ...prev, ...update } : prev;
      });
    },
    [],
  );

  const dissolveTeamGroup = useCallback((groupId: string) => {
    setState((prev) => ({ ...prev, ...handleDissolveTeamGroup(prev, groupId) }));
  }, []);

  const swapPairSides = useCallback((pairIndex: number) => {
    setState((prev) => {
      const update = handleSwapPairSides(prev, pairIndex);
      return update ? { ...prev, ...update } : prev;
    });
  }, []);

  const addPairsToTeamGroup = useCallback((groupId: string, pairIndices: number[]) => {
    setState((prev) => {
      const update = handleAddPairsToTeamGroup(prev, groupId, pairIndices);
      return update ? { ...prev, ...update } : prev;
    });
  }, []);

  const removePairFromTeamGroup = useCallback((pairIndex: number) => {
    setState((prev) => {
      const update = handleRemovePairFromTeamGroup(prev, pairIndex);
      return update ? { ...prev, ...update } : prev;
    });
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
    setState((prev) => computeDecision(prev, history, restHistory));
  }, [history, restHistory]);

  // ── 保存 ──

  const saveMatches = useCallback(async () => {
    // 表示している日付で保存する．保存の瞬間に取り直した日付を使うと，日をまたいで開いたままの
    // 画面では表示（前日）と記録（翌日の第 1 試合）が食い違う
    if (today == null) {
      setState((prev) => ({ ...prev, error: MATCH_DATE_MESSAGES.notReady }));
      return false;
    }
    // 表示の自動更新（一定間隔・画面に戻ったとき）より先に保存された場合も，表示と異なる日付では
    // 保存しない．この setState の再描画で useLocalToday が新しい日付を返し，表示が更新される
    if (localToday() !== today) {
      setState((prev) => ({ ...prev, error: MATCH_DATE_MESSAGES.changed }));
      return false;
    }

    setState((prev) => ({ ...prev, saving: true, error: null }));

    try {
      const pairs = state.decidedPairs;
      if (pairs.length === 0) {
        setState((prev) => ({ ...prev, saving: false, error: '対戦ペアがありません' }));
        return false;
      }

      const nextRes = await apiFetch(`/api/matches/next-match-no?date=${today}`);
      if (!nextRes.ok) {
        const errData = await nextRes.json().catch(() => ({}));
        throw new Error(errData.error || '試合番号の取得に失敗しました');
      }
      const { matchNo } = await nextRes.json();

      // 団体戦はペアの teamIndex（teams の添字）で結び付けて，ペアと同時に作る
      const teamIndexById = new Map(teamGroups.map((g, i) => [g.id, i]));
      const pairsPayload = pairs.map((pair) => ({
        player1Id: pair.player1.id,
        player2Id: pair.player2.id,
        player1Rank: pair.player1.rank,
        player2Rank: pair.player2.rank,
        note: pair.note,
        ...(pair.teamGroupId !== undefined && teamIndexById.has(pair.teamGroupId)
          ? { teamIndex: teamIndexById.get(pair.teamGroupId) }
          : {}),
      }));
      const teamsPayload = teamGroups.map((g) => ({ team1Name: g.team1Name, team2Name: g.team2Name }));

      const res = await apiFetch('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: today,
          matchNo,
          pairs: pairsPayload,
          restPlayerId: state.restPlayer?.id ?? null,
          ...(teamsPayload.length > 0 ? { teams: teamsPayload } : {}),
        }),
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
        teamGroups: [],
      }));
      // 同じ画面で続けて次の試合を決めるため、表示中の試合番号を保存後の番号に進める
      refreshNextMatchNo();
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
  }, [state, today, teamGroups, refreshNextMatchNo]);

  return {
    ...state,
    teamGroups,
    today,
    nextMatchNo,
    matchNoError,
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
    createTeamGroup,
    dissolveTeamGroup,
    swapPairSides,
    addPairsToTeamGroup,
    removePairFromTeamGroup,
    saveMatches,
  };
}
