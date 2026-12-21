'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { playersApiPath } from '@/constants/api';
import { MAX_CARD_DIFF } from '@/constants/match';
import { MATCH_NO_MESSAGES } from '@/constants/messages';
import { useSubmitGuard } from '@/hooks/use-submit-guard';
import { localToday } from '@/utils/local-date';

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
  /** 試合番号。その日付の次の番号を取得できていない間（取得中・取得失敗）は null */
  matchNo: number | null;
  setMatchNo: (n: number) => void;
  /** 入力可能な上限（＝末尾追加の番号）。未取得の間は null */
  maxMatchNo: number | null;
  /** 次の試合番号の取得失敗メッセージ（保存エラーの `error` とは別に表示する） */
  matchNoError: string | null;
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
  const today = localToday();
  const [date, setDate] = useState(today);
  const [matchNo, setMatchNo] = useState<number | null>(null);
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

  // 日付を変えたら常に自動採番へ戻す（手動入力は捨てる）。取得値だけをキーにすると、
  // 切替先の次の番号が偶然同じ時に手動値が残るため、日付もキーに含める（SPEC_01）。
  // 取得中・取得失敗の間は null とし、前の日付の番号で保存（繰り下げ挿入）させない。
  // effect ではなくレンダー中に調整する（effect 内の同期 setState は
  // react-hooks/set-state-in-effect に抵触する。SPEC_01「effect 内の同期 setState を避ける」）
  const { nextMatchNo: fetchedNextNo, error: matchNoError } = useNextMatchNo(date);
  const [applied, setApplied] = useState<{ date: string; nextNo: number | null } | null>(null);
  if (applied?.date !== date || applied.nextNo !== fetchedNextNo) {
    setApplied({ date, nextNo: fetchedNextNo });
    setMatchNo(fetchedNextNo);
  }
  // 入力可能な上限は取得値そのものなので state に持たない
  const maxMatchNo = fetchedNextNo;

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
    // 未取得の番号で保存すると既存の番号を誤って繰り下げうるため、取得できるまで保存させない
    if (matchNo == null) {
      setError(MATCH_NO_MESSAGES.notReady);
      return false;
    }
    if (pairs.length === 0) {
      setError('ペアを1つ以上追加してください');
      return false;
    }
    // 結果更新 API は範囲外の枚数差を拒否する。対戦を作成した後に拒否されると結果だけが
    // 失われるため、作成前に結果編集（useMatchEdit）と同じ範囲で検証する
    if (pairs.some((p) => p.cardDiff && Number(p.cardDiff) > MAX_CARD_DIFF)) {
      setError(`枚数差は0〜${MAX_CARD_DIFF}の整数で入力してください`);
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
        throw new Error(await readApiErrorMessage(res, '保存に失敗しました'));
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
    matchNoError,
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
