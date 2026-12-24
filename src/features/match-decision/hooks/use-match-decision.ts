'use client';

import { useState, useCallback, useEffect, useEffectEvent, useMemo } from 'react';

import type { RealtimeTable } from '@/constants/realtime';
import { MATCH_DECISION_REFRESH_TIMEOUT_MS, MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { MATCH_DATE_MESSAGES } from '@/constants/messages';
import { useNextMatchNo } from '@/features/match-history/hooks/use-next-match-no';
import { recheckLocalToday, useLocalToday } from '@/hooks/use-local-today';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
import { localToday } from '@/utils/local-date';

import type {
  MatchPlayer,
  MatchPair,
  MatchPreference,
  PreferenceMap,
  ReferencePeriod,
  TeamGroup,
} from '../utils/types';
import { useMatchDraft } from '../contexts/match-draft-context';
import { pairRef, type DraftAction } from '../utils/draft-actions';
import { emptyDraft, hydrateDraft } from '../utils/draft-state';
import {
  clickPairPlayer,
  clickRest,
  clickSidebarPlayer,
  resolveSelection,
  swapAction,
  type ClickResult,
  type LocalSelection,
} from '../utils/player-selection';
import type { RestRecord } from '../utils/rest-scoring';
import type { MatchRecord } from '../utils/types';

import { loadSearchTimeLimit, saveSearchTimeLimit } from './match-decision-session';
import { canDecideMatches, computeDecision } from './match-decision-compute';
import { activeTeamGroups } from './match-decision-reducers';
import type { HistoryLoad } from './use-decision-history';
import { usePairLossConfirm } from './use-pair-loss-confirm';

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

/** 次の試合番号に影響するテーブル */
const MATCH_NO_TABLES: readonly RealtimeTable[] = ['matches'];

/** 下書きを取得する前の状態 */
const EMPTY_STATE = hydrateDraft(emptyDraft(), []);

/**
 * 対戦決定の状態管理フック．
 * 参加者・ペア・休み・団体戦・対戦希望・参照期間は，かるた会で共有する下書き（useMatchDraft）が持ち，
 * 操作は選手 ID で対象を指す DraftAction にして送る．選択中の選手・探索時間・保存中の状態は端末ごとに持つ
 * @param historyLoad - 履歴の取得の状態（渡すと，「対戦を決める」のたびに履歴を取り直してから計算する）
 */
export function useMatchDecision(history: MatchRecord[], restHistory: RestRecord[], historyLoad?: HistoryLoad) {
  const draft = useMatchDraft();
  const { dispatch, commit, hasPending } = draft;
  // 表示（バナーの日付・試合番号）と保存に使う日付．サーバー描画中は null（未確定）で，
  // 開いたまま日をまたいだら自動で新しい日付に変わる
  const deviceToday = useLocalToday();
  const today = draft.date;
  const {
    nextMatchNo,
    error: matchNoError,
    refresh: refreshNextMatchNo,
    refreshSilently: refreshNextMatchNoSilently,
  } = useNextMatchNo(today, MATCH_DECISION_REFRESH_TIMEOUT_MS);
  // 他の端末が対戦を保存したら，表示中の試合番号を進める
  useRealtimeRefresh(MATCH_NO_TABLES, refreshNextMatchNoSilently);

  const [localSelection, setLocalSelection] = useState<LocalSelection | null>(null);
  const [searchTimeLimit, setSearchTimeLimitState] = useState(loadSearchTimeLimit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 「対戦を決める」の進み具合（refreshing: 履歴を取り直している，refreshed: 取り直しが終わり計算できる） */
  const [decideStep, setDecideStep] = useState<'idle' | 'refreshing' | 'refreshed'>('idle');

  const sharedState = draft.state ?? EMPTY_STATE;
  const state = useMemo<MatchDecisionState>(
    () => ({
      ...sharedState,
      searchTimeLimit,
      selection: resolveSelection(sharedState, localSelection),
      saving,
      error,
    }),
    [sharedState, searchTimeLimit, localSelection, saving, error],
  );

  const teamGroups = useMemo(
    () => activeTeamGroups(state.teamGroups ?? [], state.decidedPairs),
    [state.teamGroups, state.decidedPairs],
  );

  const selectedPlayers = useMemo(
    () => state.allPlayers.filter((p) => state.selectedIds.has(p.id)),
    [state.allPlayers, state.selectedIds],
  );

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

  const applyClick = (result: ClickResult) => {
    if ('action' in result) dispatch(result.action);
    setLocalSelection('action' in result ? null : result.selection);
  };

  const selectSidebarPlayer = (playerId: string) =>
    applyClick(clickSidebarPlayer(state.selection, playerId));

  const selectPairPlayer = (_pairIndex: number, _position: 'player1' | 'player2', playerId: string) =>
    applyClick(clickPairPlayer(state, state.selection, playerId));

  const selectRestPlayer = () => applyClick(clickRest(state, state.selection));

  const clearSelection = useCallback(() => setLocalSelection(null), []);

  // ── 操作 ──
  // 画面の部品は添字で対象を渡すため，操作した時点の状態で選手 ID に直してから送る

  /** 選択中の選手の居場所が変わる操作（選択を消してから送る） */
  const dispatchAndDeselect = (action: DraftAction) => {
    setLocalSelection(null);
    dispatch(action);
  };

  /** 添字のペアへの操作を送る（ペアが無ければ何もしない） */
  const withPair = (index: number, run: (pair: MatchPair) => void) => {
    const pair = state.decidedPairs[index];
    if (pair) run(pair);
  };

  const pairRefs = (indices: number[]) =>
    indices.flatMap((i) => (state.decidedPairs[i] ? [pairRef(state.decidedPairs[i])] : []));

  // ── 参加者 ──
  // 外した選手のペア・休みは下書きの正規化が解除し，ペアの相手は未対戦に戻る

  const setParticipant = (playerId: string, on: boolean) =>
    dispatchAndDeselect({ type: 'setParticipant', playerId, on });

  const addParticipants = (playerIds: string[]) => dispatchAndDeselect({ type: 'addParticipants', playerIds });

  const participantsClear = usePairLossConfirm(dispatchAndDeselect);
  const clearParticipants = () => participantsClear.request({ type: 'clearParticipants' });

  // ── ペア管理系 ──

  const removePair = (index: number) =>
    withPair(index, (pair) => dispatchAndDeselect({ type: 'removePair', pair: pairRef(pair) }));

  const clearAllPairs = () => dispatchAndDeselect({ type: 'clearPairs' });

  const toggleLock = (index: number) =>
    withPair(index, (pair) =>
      dispatch({ type: 'setPairLocked', pair: pairRef(pair), locked: !state.lockedIndices.has(index) }),
    );

  // ── 休み ──

  const setRestPlayer = (player: MatchPlayer | null) => {
    if (player) dispatchAndDeselect({ type: 'assignRest', playerId: player.id });
    else if (state.restPlayer) dispatchAndDeselect({ type: 'clearRest', playerId: state.restPlayer.id });
  };

  const toggleRestLock = () => {
    if (!state.restPlayer) return;
    dispatch({ type: 'setRestLocked', playerId: state.restPlayer.id, locked: !state.restLocked });
  };

  /**
   * @param pairPlayerId - 休みにする選手（掴んでいる間に添字がずれても別の選手に当たらないように使う）
   * @param draggedRestId - 休みの欄から掴んだ選手（掴んでいる間に休みが替わったら操作を捨てるために使う）
   */
  const swapWithRest = (
    pairIndex: number,
    position: 'player1' | 'player2',
    pairPlayerId?: string,
    draggedRestId?: string,
  ) =>
    withPlayer(pairIndex, position, pairPlayerId, (playerId) =>
      dispatchAndDeselect({
        type: 'movePlayerToRest',
        playerId,
        restId: draggedRestId ?? state.restPlayer?.id ?? null,
      }),
    );

  const replaceRestFromSidebar = (playerId: string) => dispatchAndDeselect({ type: 'assignRest', playerId });

  // ── 設定・対戦希望 ──

  const setReferencePeriod = (period: ReferencePeriod) => dispatch({ type: 'setReferencePeriod', period });

  const setSearchTimeLimit = useCallback((ms: number) => {
    saveSearchTimeLimit(ms);
    setSearchTimeLimitState(ms);
  }, []);

  const setPreference = (playerId: string, preference: MatchPreference | null) =>
    dispatch({ type: 'setPreference', playerId, preference });

  const clearAllPreferences = () => dispatch({ type: 'clearPreferences' });

  // ── 団体戦 ──

  const createTeamGroup = (pairIndices: number[], team1Name: string, team2Name: string) => {
    const group: TeamGroup = { id: crypto.randomUUID(), team1Name, team2Name };
    dispatch({ type: 'createTeamGroup', group, pairs: pairRefs(pairIndices) });
  };

  const dissolveTeamGroup = (groupId: string) => dispatch({ type: 'dissolveTeamGroup', groupId });

  const swapPairSides = (pairIndex: number) =>
    withPair(pairIndex, ({ player1, player2 }) =>
      dispatch({ type: 'setPairSides', p1: player2.id, p2: player1.id }),
    );

  const addPairsToTeamGroup = (groupId: string, pairIndices: number[]) =>
    dispatch({ type: 'addPairsToTeamGroup', groupId, pairs: pairRefs(pairIndices) });

  const removePairFromTeamGroup = (pairIndex: number) =>
    withPair(pairIndex, (pair) => dispatch({ type: 'removePairFromTeamGroup', pair: pairRef(pair) }));

  // ── ドラッグ系 ──

  /** ペアの選手を操作する．playerId が渡されればそれを，無ければ添字の位置にいる選手を使う */
  function withPlayer(
    pairIndex: number,
    position: 'player1' | 'player2',
    playerId: string | undefined,
    run: (playerId: string) => void,
  ) {
    const id = playerId ?? state.decidedPairs[pairIndex]?.[position].id;
    if (id !== undefined) run(id);
  }

  const swapPlayers = (
    pairIndex: number,
    position: 'player1' | 'player2',
    newPlayerId: string,
    draggedPlayerId?: string,
  ) =>
    withPlayer(pairIndex, position, draggedPlayerId, (playerId) => {
      const action = swapAction(state, playerId, newPlayerId);
      if (action) dispatch(action);
    });

  const replaceWithUnmatched = (
    pairIndex: number,
    position: 'player1' | 'player2',
    unmatchedPlayerId: string,
    draggedPlayerId?: string,
  ) =>
    withPlayer(pairIndex, position, draggedPlayerId, (playerId) =>
      dispatch({ type: 'replacePlayer', outId: playerId, inId: unmatchedPlayerId }),
    );

  // ── アルゴリズム ──

  const decideMatches = () => {
    if (decideStep !== 'idle') return;
    setError(null);
    // 結果が下書きに入るのは取り直しの後のため，前の保存の表示は押した時点で消す
    draft.clearLastCommit();
    refreshNextMatchNoSilently();
    const refreshHistory = historyLoad?.onRefreshBeforeDecide;
    if (!refreshHistory) {
      setDecideStep('refreshed');
      return;
    }
    // 他の人の保存は通知でしか分からず，接続が切れている間や通知が届く前は手元の履歴に入っていない（Issue #354）
    const refreshThenDecide = async () => {
      setDecideStep('refreshing');
      await refreshHistory();
      setDecideStep('refreshed');
    };
    void refreshThenDecide();
  };

  const applyDecision = () => {
    const lockedCount = state.lockedIndices.size;
    const decided = computeDecision(state, history, restHistory);
    // 探索は乱数と時間切れで結果が変わるため，計算した結果を操作として送る
    dispatchAndDeselect({
      type: 'applyDecision',
      pairs: decided.decidedPairs.map((pair, i) => ({
        ...pairRef(pair),
        note: pair.note,
        // computeDecision は固定したペアを先頭に並べる
        fromLocked: i < lockedCount,
      })),
      restPlayerId: decided.restPlayer?.id ?? null,
      restLocked: decided.restLocked,
      previousPairing:
        decided.previousPairing?.map((p) => ({ p1: p.player1Id, p2: p.player2Id })) ?? null,
    });
  };

  const finishDecision = useEffectEvent(() => {
    setDecideStep('idle');
    // 取り直しを待つ間も参加者・ペアを変えられるため，決められる状態かをもう一度確かめる
    if (canDecideMatches({ historyLoad, saving, reshuffleCount, unmatchedCount: unmatchedPlayers.length })) {
      applyDecision();
    }
  });

  // 押した時点ではなく，取り直しが終わった後に描画した最新の状態・履歴で計算する．
  // エフェクトなので，待っている間に画面を離れたら計算しない
  useEffect(() => {
    // 計算は 1 回の操作につき 1 度だけで，ここでの状態の更新が続けて再描画を起こすことはない
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (decideStep === 'refreshed') finishDecision();
  }, [decideStep]);

  // ── 保存 ──

  /** 保存の確認を開くときの準備（前の保存の表示を消し，試合番号を取り直す） */
  const prepareSave = () => {
    draft.clearLastCommit();
    // 他の人の保存は通知でしか分からず，接続が切れていると古い番号で確認させてしまう（Issue #360）．
    // 取り直しが終わるまで番号を出さず，確認の「保存」を押させない
    refreshNextMatchNo();
  };

  const saveMatches = async (): Promise<boolean> => {
    // 表示している日付で保存する．保存の瞬間に取り直した日付を使うと，日をまたいで開いたままの
    // 画面では表示（前日）と記録（翌日の第 1 試合）が食い違う
    if (today === null) {
      setError(MATCH_DATE_MESSAGES.notReady);
      return false;
    }
    // 表示の自動更新（一定間隔・画面に戻ったとき）より先に保存された場合も，表示と異なる日付では
    // 保存しない．表示の日付は下書きの Provider が持つため，このフックの再描画だけでは変わらない．
    // 取り直させないと，表示が前日のまま次の保存が通ってしまう（Issue #222）
    if (localToday() !== deviceToday) {
      recheckLocalToday();
      setError(MATCH_DATE_MESSAGES.changed);
      return false;
    }
    if (state.decidedPairs.length === 0) {
      setError(MATCH_DRAFT_MESSAGES.noPairs);
      return false;
    }

    setSaving(true);
    setError(null);
    // 試合番号の採番・対戦の作成・下書きの片付けはサーバーが 1 トランザクションで行う
    const result = await commit(today);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    // 同じ画面で続けて次の試合を決めるため、表示中の試合番号を保存後の番号に進める
    refreshNextMatchNo();
    return true;
  };

  return {
    ...state,
    teamGroups,
    today,
    nextMatchNo,
    matchNoError,
    /** まだサーバーに届いていない操作があるか（ある間は保存できない） */
    hasPending,
    prepareSave,
    selectedPlayers,
    unmatchedPlayers,
    isOdd,
    reshuffleCount,
    selectSidebarPlayer,
    selectPairPlayer,
    clearSelection,
    setParticipant,
    addParticipants,
    clearParticipants,
    /** 全解除でペアが消えるときの確認 */
    clearParticipantsConfirm: participantsClear.confirm,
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
    /** 「対戦を決める」を押してから，結果が出るまでの間か（ある間は決め直しも保存もできない） */
    deciding: decideStep !== 'idle',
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
