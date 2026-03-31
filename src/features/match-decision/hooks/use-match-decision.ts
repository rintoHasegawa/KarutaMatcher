'use client';

import { useState, useCallback, useRef, useEffect } from 'react';

import {
  DEFAULT_WEIGHTS,
  DEFAULT_SEARCH_TIME_LIMIT_MS,
  REFERENCE_PERIOD_TYPES,
} from '@/constants/match';

import type {
  MatchPlayer,
  MatchProposal,
  FixedPair,
  ReferencePeriod,
  SearchSettings,
} from '../utils/types';
import { searchBestMatches } from '../utils/search';
import { filterHistoryByPeriod } from '../utils/history-filter';
import { calculateRankDiff } from '../utils/scoring';
import type { MatchRecord } from '../utils/types';

type MatchDecisionState = {
  /** 全選手リスト */
  allPlayers: MatchPlayer[];
  /** 選択済み参加者の ID セット */
  selectedIds: Set<string>;
  /** 固定ペア */
  fixedPairs: FixedPair[];
  /** 休み選手 */
  restPlayer: MatchPlayer | null;
  /** 参照期間 */
  referencePeriod: ReferencePeriod;
  /** 探索時間上限（ミリ秒） */
  searchTimeLimit: number;
  /** 対戦案 */
  proposal: MatchProposal | null;
  /** 保存中フラグ */
  saving: boolean;
  /** エラーメッセージ */
  error: string | null;
};

/** 対戦決定の状態管理フック */
export function useMatchDecision(allPlayers: MatchPlayer[], history: MatchRecord[]) {
  const [state, setState] = useState<MatchDecisionState>({
    allPlayers,
    selectedIds: new Set<string>(),
    fixedPairs: [],
    restPlayer: null,
    referencePeriod: { type: REFERENCE_PERIOD_TYPES.ALL },
    searchTimeLimit: DEFAULT_SEARCH_TIME_LIMIT_MS,
    proposal: null,
    saving: false,
    error: null,
  });

  // proposal の最新値を ref で追跡（saveMatches の async 処理で使用）
  const proposalRef = useRef(state.proposal);
  useEffect(() => {
    proposalRef.current = state.proposal;
  }, [state.proposal]);

  /** 参加者の選択・解除 */
  const togglePlayer = useCallback((playerId: string) => {
    setState((prev) => {
      const next = new Set(prev.selectedIds);
      if (next.has(playerId)) {
        next.delete(playerId);
        // 選択解除時に固定ペアからも除去
        const fixedPairs = prev.fixedPairs.filter(
          (fp) => fp.player1Id !== playerId && fp.player2Id !== playerId,
        );
        // 休み選手の解除
        const restPlayer =
          prev.restPlayer?.id === playerId ? null : prev.restPlayer;
        return { ...prev, selectedIds: next, fixedPairs, restPlayer, proposal: null };
      }
      next.add(playerId);
      return { ...prev, selectedIds: next, proposal: null };
    });
  }, []);

  /** 全選択（IDリストが渡された場合は既存選択にマージ） */
  const selectAll = useCallback((ids?: string[]) => {
    setState((prev) => {
      const newIds = ids
        ? new Set([...prev.selectedIds, ...ids])
        : new Set(prev.allPlayers.map((p) => p.id));
      return { ...prev, selectedIds: newIds, proposal: null };
    });
  }, []);

  /** 全解除 */
  const deselectAll = useCallback(() => {
    setState((prev) => ({
      ...prev,
      selectedIds: new Set<string>(),
      fixedPairs: [],
      restPlayer: null,
      proposal: null,
    }));
  }, []);

  /** 固定ペアを追加 */
  const addFixedPair = useCallback((player1Id: string, player2Id: string) => {
    setState((prev) => ({
      ...prev,
      fixedPairs: [...prev.fixedPairs, { player1Id, player2Id }],
      proposal: null,
    }));
  }, []);

  /** 固定ペアを削除 */
  const removeFixedPair = useCallback((index: number) => {
    setState((prev) => ({
      ...prev,
      fixedPairs: prev.fixedPairs.filter((_, i) => i !== index),
      proposal: null,
    }));
  }, []);

  /** 休み選手を設定 */
  const setRestPlayer = useCallback((player: MatchPlayer | null) => {
    setState((prev) => {
      // 休み選手が固定ペアに含まれていたら除去
      const fixedPairs = player
        ? prev.fixedPairs.filter(
            (fp) => fp.player1Id !== player.id && fp.player2Id !== player.id,
          )
        : prev.fixedPairs;
      return { ...prev, restPlayer: player, fixedPairs, proposal: null };
    });
  }, []);

  /** 参照期間を変更 */
  const setReferencePeriod = useCallback((period: ReferencePeriod) => {
    setState((prev) => ({ ...prev, referencePeriod: period, proposal: null }));
  }, []);

  /** 探索時間を変更 */
  const setSearchTimeLimit = useCallback((ms: number) => {
    setState((prev) => ({ ...prev, searchTimeLimit: ms }));
  }, []);

  /** 対戦を決定する */
  const decideMatches = useCallback(() => {
    setState((prev) => {
      const participants = prev.allPlayers.filter(
        (p) => prev.selectedIds.has(p.id) && p.id !== prev.restPlayer?.id,
      );

      if (participants.length < 2) {
        return { ...prev, error: '参加者を 2 人以上選択してください' };
      }

      if (participants.length % 2 !== 0) {
        return { ...prev, error: '参加者が奇数です。休み選手を選択してください' };
      }

      const filteredHistory = filterHistoryByPeriod(history, prev.referencePeriod);

      const settings: SearchSettings = {
        timeLimitMs: prev.searchTimeLimit,
        weights: { ...DEFAULT_WEIGHTS },
      };

      const proposal = searchBestMatches(
        participants,
        filteredHistory,
        prev.fixedPairs,
        prev.restPlayer,
        settings,
      );

      return { ...prev, proposal, error: null };
    });
  }, [history]);

  /** 手動でペアの選手を入れ替える */
  const swapPlayers = useCallback(
    (pairIndex: number, position: 'player1' | 'player2', newPlayerId: string) => {
      setState((prev) => {
        if (!prev.proposal) return prev;

        const newPairs = [...prev.proposal.pairs];
        const targetPair = { ...newPairs[pairIndex] };
        const newPlayer = prev.allPlayers.find((p) => p.id === newPlayerId);
        if (!newPlayer) return prev;

        // 入れ替え先のペアを探す
        const otherPairIndex = newPairs.findIndex(
          (p, i) =>
            i !== pairIndex &&
            (p.player1.id === newPlayerId || p.player2.id === newPlayerId),
        );

        const oldPlayer = targetPair[position];

        if (otherPairIndex >= 0) {
          // 他のペア内の選手と交換
          const otherPair = { ...newPairs[otherPairIndex] };
          if (otherPair.player1.id === newPlayerId) {
            otherPair.player1 = oldPlayer;
          } else {
            otherPair.player2 = oldPlayer;
          }
          // 級差を再計算
          otherPair.rankDiff = calculateRankDiff(
            otherPair.player1.rank,
            otherPair.player2.rank,
          );
          newPairs[otherPairIndex] = otherPair;
        }

        targetPair[position] = newPlayer;
        targetPair.rankDiff = calculateRankDiff(
          targetPair.player1.rank,
          targetPair.player2.rank,
        );
        // 手動変更時は注釈をクリア
        targetPair.note = '';
        newPairs[pairIndex] = targetPair;

        return {
          ...prev,
          proposal: { ...prev.proposal, pairs: newPairs },
        };
      });
    },
    [],
  );

  /** 対戦案を確定して保存する */
  const saveMatches = useCallback(async () => {
    const currentProposal = proposalRef.current;
    if (!currentProposal) return false;

    setState((prev) => ({ ...prev, saving: true, error: null }));

    try {
      const today = new Date().toISOString().split('T')[0];

      const nextRes = await fetch(`/api/matches/next-match-no?date=${today}`);
      if (!nextRes.ok) {
        const errData = await nextRes.json().catch(() => ({}));
        throw new Error(errData.error || '試合番号の取得に失敗しました');
      }
      const { matchNo } = await nextRes.json();

      const pairs = currentProposal.pairs.map((pair) => ({
        player1Id: pair.player1.id,
        player2Id: pair.player2.id,
        note: pair.note,
      }));

      const res = await fetch('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: today, matchNo, pairs }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || '保存に失敗しました');
      }

      setState((prev) => ({ ...prev, saving: false, proposal: null }));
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
  }, []);

  const selectedPlayers = allPlayers.filter((p) => state.selectedIds.has(p.id));
  const isOdd = selectedPlayers.length % 2 !== 0;
  const needsRestPlayer = isOdd && !state.restPlayer;

  return {
    ...state,
    selectedPlayers,
    isOdd,
    needsRestPlayer,
    togglePlayer,
    selectAll,
    deselectAll,
    addFixedPair,
    removeFixedPair,
    setRestPlayer,
    setReferencePeriod,
    setSearchTimeLimit,
    decideMatches,
    swapPlayers,
    saveMatches,
  };
}
