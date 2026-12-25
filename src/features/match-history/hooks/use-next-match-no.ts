'use client';

import { useState, useEffect, useCallback } from 'react';

import { apiFetch } from '@/lib/api/client';
import { MATCH_DRAFT_REQUEST_TIMEOUT_MS } from '@/constants/match-draft';
import { MATCH_NO_MESSAGES } from '@/constants/messages';

/** 取得結果（成功時は番号、失敗時はエラーメッセージ） */
type FetchResult = { matchNo: number; error: null } | { matchNo: null; error: string };

type UseNextMatchNoReturn = {
  /** 指定日の次の試合番号。取得中・取得失敗時は null */
  nextMatchNo: number | null;
  /** 指定日の番号を取得中か */
  loading: boolean;
  /** 取得失敗時のエラーメッセージ */
  error: string | null;
  /** 同じ日付の番号を取り直す（保存で番号が進んだ後に呼ぶ） */
  refresh: () => void;
  /** 取り直している間も前の番号を出したままにする（他の人の保存を反映するとき） */
  refreshSilently: () => void;
  /** 取得に失敗した番号を，エラーを出したまま取り直す（利用者が「再試行」を押したとき） */
  retry: () => void;
  /** `retry` による取り直しの最中か */
  retrying: boolean;
};

/**
 * 指定日の次の試合番号を取得するフック
 *
 * - 日付が変わったら直ちに未取得（null）へ戻し、前の日付の番号を使わせない
 * - 取得失敗は握りつぶさず `error` で返す（番号は null のまま）
 * - 日付切替前の古い応答は破棄する
 * - 保存後など同じ日付のまま番号が進んだときは `refresh` で取り直す
 * - 日付が未確定（null．サーバー描画・ハイドレーション中）の間は取得せず、未取得のまま返す
 * @param timeoutMs - 応答が無い取得を失敗とみなすまでの時間（未取得のまま保存できない状態を続けないため）
 */
export function useNextMatchNo(
  date: string | null,
  timeoutMs: number = MATCH_DRAFT_REQUEST_TIMEOUT_MS,
): UseNextMatchNoReturn {
  const [result, setResult] = useState<FetchResult | null>(null);
  const [retrying, setRetrying] = useState(false);

  // 日付が変わったら前の日付の結果を捨てる。effect 内で同期的に setState すると
  // react-hooks/set-state-in-effect に抵触するため、レンダー中に調整する（SPEC_01）
  const [resultDate, setResultDate] = useState(date);
  if (resultDate !== date) {
    setResultDate(date);
    setResult(null);
    setRetrying(false);
  }

  // 日付が同じままでも取り直せるよう、effect の再実行のきっかけを state で持つ
  const [reloadKey, setReloadKey] = useState(0);
  const refresh = useCallback(() => {
    // 取り直し中に進む前の番号を表示し続けないよう、未取得へ戻す
    setResult(null);
    setReloadKey((k) => k + 1);
  }, []);

  const refreshSilently = useCallback(() => setReloadKey((k) => k + 1), []);

  const retry = useCallback(() => {
    setRetrying(true);
    refreshSilently();
  }, [refreshSilently]);

  useEffect(() => {
    // 未確定の日付で API を呼ばない（date=null を送ると不正な日付として失敗表示になる）
    if (date == null) return;
    let cancelled = false;
    async function fetchNextNo() {
      try {
        const res = await apiFetch(`/api/matches/next-match-no?date=${date}`, {
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new Error(MATCH_NO_MESSAGES.fetchFailed);
        const { matchNo } = await res.json();
        if (typeof matchNo !== 'number') throw new Error(MATCH_NO_MESSAGES.fetchFailed);
        if (!cancelled) setResult({ matchNo, error: null });
      } catch {
        if (!cancelled) setResult({ matchNo: null, error: MATCH_NO_MESSAGES.fetchFailed });
      }
      // 途中で別の取り直しに替わったときは，そちらの応答で終える
      if (!cancelled) setRetrying(false);
    }
    fetchNextNo();
    return () => { cancelled = true; };
  }, [date, reloadKey, timeoutMs]);

  // 日付切替直後のレンダーでは result がまだ前の日付のものなので、日付が一致する時だけ使う
  const current = resultDate === date ? result : null;
  return {
    nextMatchNo: current?.matchNo ?? null,
    loading: current == null,
    error: current?.error ?? null,
    refresh,
    refreshSilently,
    retry,
    retrying,
  };
}
