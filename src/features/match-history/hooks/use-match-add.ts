'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';

import { apiFetch } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { useSubmitGuard } from '@/hooks/use-submit-guard';

import type { EditPlayer } from '../utils/types';
import { useNextMatchNo } from './use-next-match-no';

/** 追加するペアの入力状態 */
export type AddPairEntry = {
  player1Id: string;
  player2Id: string;
  winnerId: string | null;
  cardDiff: string;
  note: string;
};

type UseMatchAddReturn = {
  date: string;
  setDate: (date: string) => void;
  matchNo: number;
  setMatchNo: (n: number) => void;
  maxMatchNo: number;
  pairs: AddPairEntry[];
  players: EditPlayer[];
  loading: boolean;
  saving: boolean;
  error: string | null;
  addPair: (player1Id: string, player2Id: string) => void;
  removePair: (index: number) => void;
  updatePair: (index: number, field: keyof AddPairEntry, value: string | null) => void;
  /**
   * 対戦を保存する
   * 成功時は保存中状態を解除しない（呼び出し側が画面遷移する前提。遷移完了までの再送信を防ぐ）
   * @returns 保存に成功したら true。失敗・送信中の再呼び出しは false
   */
  save: () => Promise<boolean>;
  usedPlayerIds: Set<string>;
};

export function useMatchAdd(): UseMatchAddReturn {
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [matchNo, setMatchNo] = useState(1);
  const [pairs, setPairs] = useState<AddPairEntry[]>([]);
  const [players, setPlayers] = useState<EditPlayer[]>([]);
  const [loading, setLoading] = useState(true);
  const { submitting: saving, beginSubmit, endSubmit } = useSubmitGuard();
  const [error, setError] = useState<string | null>(null);

  // 選手一覧を取得
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await apiFetch(playersApiPath('active'));
        if (!res.ok) throw new Error('選手データの取得に失敗しました');
        const data = await res.json();
        if (!cancelled) {
          setPlayers(
            data.map((p: EditPlayer) => ({
              id: p.id,
              name: p.name,
              name_kana: p.name_kana,
              rank: p.rank,
              deleted_at: p.deleted_at,
            })),
          );
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'エラーが発生しました');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  // 日付変更時に次の試合番号を反映（取得値が変わった時だけ追従させ、それ以外は利用者の入力を保つ）
  // effect ではなくレンダー中に調整することで、余分な再レンダーを挟まずに同じ結果を得る
  const fetchedNextNo = useNextMatchNo(date);
  const [appliedNextNo, setAppliedNextNo] = useState<number | null>(null);
  if (fetchedNextNo !== appliedNextNo) {
    setAppliedNextNo(fetchedNextNo);
    if (fetchedNextNo != null) setMatchNo(fetchedNextNo);
  }
  // 入力可能な上限は取得値そのものなので state に持たない（未取得時は 1）
  const maxMatchNo = fetchedNextNo ?? 1;

  const usedPlayerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const pair of pairs) {
      ids.add(pair.player1Id);
      ids.add(pair.player2Id);
    }
    return ids;
  }, [pairs]);

  const addPair = useCallback((player1Id: string, player2Id: string) => {
    setPairs((prev) => [
      ...prev,
      { player1Id, player2Id, winnerId: null, cardDiff: '', note: '' },
    ]);
  }, []);

  const removePair = useCallback((index: number) => {
    setPairs((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const updatePair = useCallback(
    (index: number, field: keyof AddPairEntry, value: string | null) => {
      setPairs((prev) =>
        prev.map((p, i) => (i === index ? { ...p, [field]: value } : p)),
      );
    },
    [],
  );

  const save = useCallback(async (): Promise<boolean> => {
    if (pairs.length === 0) {
      setError('ペアを1つ以上追加してください');
      return false;
    }

    if (!beginSubmit()) return false;
    setError(null);

    try {
      // 1. ペアを一括作成
      const postBody = {
        date,
        matchNo,
        shiftExisting: true,
        pairs: pairs.map((p) => {
          const p1 = players.find((pl) => pl.id === p.player1Id);
          const p2 = players.find((pl) => pl.id === p.player2Id);
          return {
            player1Id: p.player1Id,
            player2Id: p.player2Id,
            player1Rank: p1?.rank ?? 'F',
            player2Rank: p2?.rank ?? 'F',
            note: p.note,
          };
        }),
      };

      const res = await apiFetch('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(postBody),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error ?? '保存に失敗しました');
      }

      const created = await res.json();

      // 2. 勝敗・枚差が入力されているペアを更新
      for (let i = 0; i < pairs.length; i++) {
        const pair = pairs[i];
        const record = created[i];
        if (!record) continue;

        const hasResult = pair.winnerId || pair.cardDiff;
        if (!hasResult) continue;

        const updateBody: Record<string, unknown> = {};
        if (pair.winnerId) updateBody.winner_id = pair.winnerId;
        if (pair.cardDiff) updateBody.card_diff = Number(pair.cardDiff);

        await apiFetch(`/api/matches/${record.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updateBody),
        });
      }

      // 成功時は endSubmit しない（呼び出し側の画面遷移が完了するまで保存ボタンを無効のままにする）
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
      endSubmit();
      return false;
    }
  }, [date, matchNo, pairs, players, beginSubmit, endSubmit]);

  return {
    date,
    setDate,
    matchNo,
    setMatchNo,
    maxMatchNo,
    pairs,
    players,
    loading,
    saving,
    error,
    addPair,
    removePair,
    updatePair,
    save,
    usedPlayerIds,
  };
}
