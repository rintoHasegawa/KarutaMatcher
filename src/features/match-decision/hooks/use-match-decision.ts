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
import { calculateRankDiff } from '../utils/scoring';
import type { MatchRecord } from '../utils/types';

/** 選択中の選手の位置 */
export type PlayerSelection =
  | { source: 'sidebar'; playerId: string }
  | { source: 'pair'; playerId: string; pairIndex: number; position: 'player1' | 'player2' };

type MatchDecisionState = {
  /** 全選手リスト */
  allPlayers: MatchPlayer[];
  /** 選択済み参加者の ID セット */
  selectedIds: Set<string>;
  /** 決定済みペア（手動・自動を統合） */
  decidedPairs: MatchPair[];
  /** 固定ペアのインデックス */
  lockedIndices: Set<number>;
  /** 選択中の選手 */
  selection: PlayerSelection | null;
  /** 休み選手 */
  restPlayer: MatchPlayer | null;
  /** 参照期間 */
  referencePeriod: ReferencePeriod;
  /** 探索時間上限（ミリ秒） */
  searchTimeLimit: number;
  /** 保存中フラグ */
  saving: boolean;
  /** エラーメッセージ */
  error: string | null;
  /** 前回のアルゴリズム結果（重複回避用） */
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

  /** ペアに含まれる選手IDのセット */
  const pairedPlayerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const pair of state.decidedPairs) {
      ids.add(pair.player1.id);
      ids.add(pair.player2.id);
    }
    return ids;
  }, [state.decidedPairs]);

  /** 未対戦の参加者 */
  const unmatchedPlayers = useMemo(() => {
    return selectedPlayers.filter(
      (p) => !pairedPlayerIds.has(p.id) && p.id !== state.restPlayer?.id,
    );
  }, [selectedPlayers, pairedPlayerIds, state.restPlayer]);

  const isOdd = selectedPlayers.length % 2 !== 0;
  const needsRestPlayer = isOdd && !state.restPlayer;

  /** 再マッチ可能な選手数（非固定ペアの選手 + 未対戦） */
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

  /** サイドバーの選手を選択 */
  const selectSidebarPlayer = useCallback((playerId: string) => {
    setState((prev) => {
      // 同じ選手を再クリック → 選択解除
      if (prev.selection?.playerId === playerId) {
        return { ...prev, selection: null };
      }

      const newSelection: PlayerSelection = { source: 'sidebar', playerId };

      // 前回の選択がない → 1人目選択
      if (!prev.selection) {
        return { ...prev, selection: newSelection };
      }

      // 前回もサイドバー → 未対戦同士でペア作成
      if (prev.selection.source === 'sidebar') {
        const player1 = prev.allPlayers.find((p) => p.id === prev.selection!.playerId);
        const player2 = prev.allPlayers.find((p) => p.id === playerId);
        if (!player1 || !player2) return { ...prev, selection: null };

        const newPair: MatchPair = {
          player1,
          player2,
          rankDiff: calculateRankDiff(player1.rank, player2.rank),
          note: '',
        };
        return { ...prev, decidedPairs: [...prev.decidedPairs, newPair], selection: null };
      }

      // 前回がペア → ペアの選手をこのサイドバー選手で差し替え
      const sel = prev.selection; // source === 'pair'
      const newPlayer = prev.allPlayers.find((p) => p.id === playerId);
      if (!newPlayer) return { ...prev, selection: null };

      const newPairs = [...prev.decidedPairs];
      const targetPair = { ...newPairs[sel.pairIndex] };
      targetPair[sel.position] = newPlayer;
      targetPair.rankDiff = calculateRankDiff(targetPair.player1.rank, targetPair.player2.rank);
      targetPair.note = '';
      newPairs[sel.pairIndex] = targetPair;
      return { ...prev, decidedPairs: newPairs, selection: null };
    });
  }, []);

  /** ペア内の選手を選択 */
  const selectPairPlayer = useCallback(
    (pairIndex: number, position: 'player1' | 'player2', playerId: string) => {
      setState((prev) => {
        // 同じ選手を再クリック → 選択解除
        if (
          prev.selection?.source === 'pair' &&
          prev.selection.pairIndex === pairIndex &&
          prev.selection.position === position
        ) {
          return { ...prev, selection: null };
        }

        const newSelection: PlayerSelection = { source: 'pair', playerId, pairIndex, position };

        // 前回の選択がない → 1人目選択
        if (!prev.selection) {
          return { ...prev, selection: newSelection };
        }

        // 前回がサイドバー → サイドバーの選手でペアの選手を差し替え
        if (prev.selection.source === 'sidebar') {
          const newPlayer = prev.allPlayers.find((p) => p.id === prev.selection!.playerId);
          if (!newPlayer) return { ...prev, selection: null };

          const newPairs = [...prev.decidedPairs];
          const targetPair = { ...newPairs[pairIndex] };
          targetPair[position] = newPlayer;
          targetPair.rankDiff = calculateRankDiff(targetPair.player1.rank, targetPair.player2.rank);
          targetPair.note = '';
          newPairs[pairIndex] = targetPair;
          return { ...prev, decidedPairs: newPairs, selection: null };
        }

        // 前回もペア → swapPlayers と同じ処理
        const sel = prev.selection; // source === 'pair'
        const newPairs = [...prev.decidedPairs];
        const targetPair = { ...newPairs[sel.pairIndex] };

        // 同一ペア内の入れ替え
        if (sel.pairIndex === pairIndex) {
          const temp = targetPair.player1;
          targetPair.player1 = targetPair.player2;
          targetPair.player2 = temp;
          newPairs[sel.pairIndex] = targetPair;
          return { ...prev, decidedPairs: newPairs, selection: null };
        }

        // 異なるペア間の入れ替え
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
        return { ...prev, decidedPairs: newPairs, selection: null };
      });
    },
    [],
  );

  /** 選択解除 */
  const clearSelection = useCallback(() => {
    setState((prev) => ({ ...prev, selection: null }));
  }, []);

  /** ペアを削除 */
  const removePair = useCallback((index: number) => {
    setState((prev) => {
      const newPairs = prev.decidedPairs.filter((_, i) => i !== index);
      // インデックスをずらして lockedIndices を再構築
      const newLocked = new Set<number>();
      for (const li of prev.lockedIndices) {
        if (li < index) newLocked.add(li);
        else if (li > index) newLocked.add(li - 1);
      }
      return { ...prev, decidedPairs: newPairs, lockedIndices: newLocked };
    });
  }, []);

  /** ペアの固定/解除をトグル */
  const toggleLock = useCallback((index: number) => {
    setState((prev) => {
      const next = new Set(prev.lockedIndices);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return { ...prev, lockedIndices: next };
    });
  }, []);

  /** 休み選手を設定 */
  const setRestPlayer = useCallback((player: MatchPlayer | null) => {
    setState((prev) => {
      // 休み選手がペアに含まれていたらそのペアを除去
      let decidedPairs = prev.decidedPairs;
      let lockedIndices = prev.lockedIndices;
      if (player) {
        const removeIndex = decidedPairs.findIndex(
          (p) => p.player1.id === player.id || p.player2.id === player.id,
        );
        if (removeIndex >= 0) {
          decidedPairs = decidedPairs.filter((_, i) => i !== removeIndex);
          const newLocked = new Set<number>();
          for (const li of lockedIndices) {
            if (li < removeIndex) newLocked.add(li);
            else if (li > removeIndex) newLocked.add(li - 1);
          }
          lockedIndices = newLocked;
        }
      }
      return { ...prev, restPlayer: player, decidedPairs, lockedIndices };
    });
  }, []);

  /** 参照期間を変更 */
  const setReferencePeriod = useCallback((period: ReferencePeriod) => {
    setState((prev) => ({ ...prev, referencePeriod: period }));
  }, []);

  /** 探索時間を変更 */
  const setSearchTimeLimit = useCallback((ms: number) => {
    setState((prev) => ({ ...prev, searchTimeLimit: ms }));
  }, []);

  /** 対戦を決定する（固定ペアを残し、非固定ペアの選手 + 未対戦で再実行） */
  const decideMatches = useCallback(() => {
    setState((prev) => {
      // 固定ペアを保持
      const lockedPairs = prev.decidedPairs.filter((_, i) => prev.lockedIndices.has(i));
      const lockedPlayerIds = new Set(
        lockedPairs.flatMap((p) => [p.player1.id, p.player2.id]),
      );

      // 固定ペア・休み選手を除いた参加者でアルゴリズム実行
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

      // 前回のペアリングを保存（次回の除外用）
      const newPreviousPairing = proposal.pairs.map((p) => ({
        player1Id: p.player1.id,
        player2Id: p.player2.id,
      }));

      // 固定ペア + アルゴリズム結果
      const newPairs = [...lockedPairs, ...proposal.pairs];
      // 固定インデックスは先頭 N 個
      const newLocked = rebuildLockedIndices(lockedPairs.length);

      return { ...prev, decidedPairs: newPairs, lockedIndices: newLocked, previousPairing: newPreviousPairing, error: null };
    });
  }, [history]);

  /** 手動でペアの選手を入れ替える */
  const swapPlayers = useCallback(
    (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => {
      setState((prev) => {
        if (pairIndex < 0 || pairIndex >= prev.decidedPairs.length) return prev;

        const newPairs = [...prev.decidedPairs];
        const targetPair = { ...newPairs[pairIndex] };
        const newPlayer = prev.allPlayers.find((p) => p.id === newPlayerId);
        if (!newPlayer) return prev;

        const otherPairIndex = newPairs.findIndex(
          (p, i) =>
            i !== pairIndex &&
            (p.player1.id === newPlayerId || p.player2.id === newPlayerId),
        );

        // 同一ペア内の入れ替え
        const oppositePosition = position === 'player1' ? 'player2' : 'player1';
        if (targetPair[oppositePosition].id === newPlayerId) {
          const temp = targetPair.player1;
          targetPair.player1 = targetPair.player2;
          targetPair.player2 = temp;
          newPairs[pairIndex] = targetPair;
          return { ...prev, decidedPairs: newPairs };
        }

        const oldPlayer = targetPair[position];

        if (otherPairIndex >= 0) {
          const otherPair = { ...newPairs[otherPairIndex] };
          if (otherPair.player1.id === newPlayerId) {
            otherPair.player1 = oldPlayer;
          } else {
            otherPair.player2 = oldPlayer;
          }
          otherPair.rankDiff = calculateRankDiff(
            otherPair.player1.rank,
            otherPair.player2.rank,
          );
          otherPair.note = '';
          newPairs[otherPairIndex] = otherPair;
        }

        targetPair[position] = newPlayer;
        targetPair.rankDiff = calculateRankDiff(
          targetPair.player1.rank,
          targetPair.player2.rank,
        );
        targetPair.note = '';
        newPairs[pairIndex] = targetPair;

        return { ...prev, decidedPairs: newPairs };
      });
    },
    [],
  );

  /** サイドバーの未対戦選手でペア内の選手を差し替える */
  const replaceWithUnmatched = useCallback(
    (pairIndex: number, position: 'player1' | 'player2', unmatchedPlayerId: string) => {
      setState((prev) => {
        if (pairIndex < 0 || pairIndex >= prev.decidedPairs.length) return prev;

        const newPlayer = prev.allPlayers.find((p) => p.id === unmatchedPlayerId);
        if (!newPlayer) return prev;

        const isInPair = prev.decidedPairs.some(
          (p) => p.player1.id === unmatchedPlayerId || p.player2.id === unmatchedPlayerId,
        );
        if (isInPair) return prev;

        const newPairs = [...prev.decidedPairs];
        const targetPair = { ...newPairs[pairIndex] };
        targetPair[position] = newPlayer;
        targetPair.rankDiff = calculateRankDiff(
          targetPair.player1.rank,
          targetPair.player2.rank,
        );
        targetPair.note = '';
        newPairs[pairIndex] = targetPair;

        return { ...prev, decidedPairs: newPairs };
      });
    },
    [],
  );

  /** 対戦案を確定して保存する */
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

/** 0〜count-1 の Set を作る（固定ペアのインデックス再構築用） */
function rebuildLockedIndices(count: number): Set<number> {
  const set = new Set<number>();
  for (let i = 0; i < count; i++) set.add(i);
  return set;
}
