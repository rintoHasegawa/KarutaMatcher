'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { INVALID_CARD_DIFF_MESSAGE } from '@/lib/api/match-validation';
import { playersApiPath } from '@/constants/api';
import { MAX_CARD_DIFF } from '@/constants/match';
import { MATCH_NO_MESSAGES } from '@/constants/messages';
import { useRealtimeRefresh } from '@/hooks/use-realtime-refresh';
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
  /** 次の試合番号を取り直す（入力中のペアと選んだ途中の番号は残す） */
  retryMatchNo: () => void;
  /** 「再試行」による番号の取り直しの最中か */
  matchNoRetrying: boolean;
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

async function fetchActivePlayers(): Promise<EditPlayer[]> {
  const res = await apiFetch(playersApiPath('active'));
  if (!res.ok) throw new Error('選手データの取得に失敗しました');
  const data: EditPlayer[] = await res.json();
  return data.map((p) => ({
    id: p.id,
    name: p.name,
    name_kana: p.name_kana,
    rank: p.rank,
    deleted_at: p.deleted_at,
  }));
}

export function useMatchAdd(): UseMatchAddReturn {
  const today = localToday();
  const [date, setDate] = useState(today);
  const [matchNo, setMatchNoValue] = useState<number | null>(null);
  /** 利用者が選んだ途中の番号（末尾より前）．末尾への追加のままなら null */
  const [insertNo, setInsertNo] = useState<number | null>(null);
  const [pairs, setPairs] = useState<AddPairEntry[]>([]);
  /** 最後に取得した候補と，取り直しで候補から外れた選手 */
  const [roster, setRoster] = useState<{ active: EditPlayer[]; dropped: EditPlayer[] }>({ active: [], dropped: [] });
  /** 選手の取得の番号と，反映した最後の番号（遅れて届いた古い応答で上書きしないため） */
  const lastRequestRef = useRef(0);
  const lastAppliedRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const { submitting: saving, beginSubmit, endSubmit } = useSubmitGuard();
  const [error, setError] = useState<string | null>(null);

  const applyPlayers = useCallback((request: number, data: EditPlayer[]) => {
    if (request < lastAppliedRef.current) return;
    lastAppliedRef.current = request;
    const ids = new Set(data.map((p) => p.id));
    setRoster((prev) => ({
      active: data,
      dropped: [...prev.active, ...prev.dropped].filter((p) => !ids.has(p.id)),
    }));
  }, []);

  // 選手一覧を取得
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      const request = ++lastRequestRef.current;
      try {
        const data = await fetchActivePlayers();
        if (!cancelled) applyPlayers(request, data);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'エラーが発生しました');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [applyPlayers]);

  // ほかの人が選手を追加・変更したら候補に反映する
  useRealtimeRefresh(['players'], async () => {
    const request = ++lastRequestRef.current;
    try {
      applyPlayers(request, await fetchActivePlayers());
    } catch (e) {
      console.error('Failed to refresh players:', e);
    }
  });

  // 日付を変えたら常に自動採番へ戻す（手動入力は捨てる）。取得値だけをキーにすると、
  // 切替先の次の番号が偶然同じ時に手動値が残るため、日付もキーに含める（SPEC_01）。
  // 取得中・取得失敗の間は null とし、前の日付の番号で保存（繰り下げ挿入）させない。
  // effect ではなくレンダー中に調整する（effect 内の同期 setState は
  // react-hooks/set-state-in-effect に抵触する。SPEC_01「effect 内の同期 setState を避ける」）
  const {
    nextMatchNo: fetchedNextNo,
    error: matchNoError,
    refreshSilently,
    retry: retryMatchNo,
    retrying: matchNoRetrying,
  } = useNextMatchNo(date);
  // ほかの人が対戦を保存したら末尾の番号を取り直す（古い末尾のまま保存すると，その人の試合を繰り下げてしまうため）
  useRealtimeRefresh(['matches'], refreshSilently);
  const [applied, setApplied] = useState<{ date: string; nextNo: number | null } | null>(null);
  if (applied?.date !== date || applied.nextNo !== fetchedNextNo) {
    // 同じ日付の取り直しでは，選んだ途中の番号が新しい末尾より前にある限り保つ
    const keptNo = applied?.date === date ? insertNo : null;
    const keepsInsert = keptNo != null && fetchedNextNo != null && keptNo < fetchedNextNo;
    setApplied({ date, nextNo: fetchedNextNo });
    setMatchNoValue(keepsInsert ? keptNo : fetchedNextNo);
    // 取り直しに失敗した間（null）は，次に取得できたときに戻せるよう覚えておく
    setInsertNo(keepsInsert || fetchedNextNo == null ? keptNo : null);
  }
  const setMatchNo = useCallback(
    (n: number) => {
      setMatchNoValue(n);
      setInsertNo(fetchedNextNo != null && n < fetchedNextNo ? n : null);
    },
    [fetchedNextNo],
  );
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

  // 入力途中のペアの選手は，候補から外れても名前と級を引けるよう残す．
  // 取り直しを待つ間にもペアは増えるため，応答時ではなく今のペアで決める
  const players = useMemo(
    () => [...roster.active, ...roster.dropped.filter((p) => usedPlayerIds.has(p.id))],
    [roster, usedPlayerIds],
  );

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
    // 入力欄の max は保存ボタンでは検証されないため，ここで確かめる
    if (maxMatchNo != null && matchNo > maxMatchNo) {
      setError(MATCH_NO_MESSAGES.exceedsMax(maxMatchNo));
      return false;
    }
    if (pairs.length === 0) {
      setError('ペアを1つ以上追加してください');
      return false;
    }
    // 範囲外の枚数差はサーバーも拒否するが、送信前に結果編集（useMatchEdit）と同じ範囲で
    // 検証し、具体的なメッセージをすぐ出す
    if (pairs.some((p) => p.cardDiff && Number(p.cardDiff) > MAX_CARD_DIFF)) {
      setError(INVALID_CARD_DIFF_MESSAGE);
      return false;
    }

    if (!beginSubmit()) return false;
    setError(null);

    try {
      // 結果（勝者・枚数差）も作成と同じリクエストで送る。作成と結果更新を分けると、
      // 作成済みで結果の無い対戦が残り、再送で同じ対戦が重複作成・番号が繰り下がりうるため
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
            winnerId: p.winnerId || null,
            cardDiff: p.cardDiff ? Number(p.cardDiff) : null,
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

      // 成功時は endSubmit しない（呼び出し側の画面遷移が完了するまで保存ボタンを無効のままにする）
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました');
      endSubmit();
      return false;
    }
  }, [date, matchNo, maxMatchNo, pairs, players, beginSubmit, endSubmit]);

  return {
    date,
    setDate,
    matchNo,
    setMatchNo,
    maxMatchNo,
    matchNoError,
    retryMatchNo,
    matchNoRetrying,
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
