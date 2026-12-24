'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import type { AttendanceDay } from '@/types/attendance';
import { formatErrorMessage } from '@/utils/error-message';

import { attendanceDaySource } from '../utils/attendance-day';

type RefreshMode = 'auto' | 'force' | 'none';

/** 対戦の日の出欠を取得する（失敗時は理由のメッセージを throw する） */
async function fetchAttendanceDay(date: string, refresh: RefreshMode): Promise<AttendanceDay> {
  let res: Response;
  try {
    res = await apiFetch('/api/attendance-sheets/day', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, refresh }),
    });
  } catch {
    throw new Error(ATTENDANCE_MESSAGES.connectionFailed);
  }
  if (!res.ok) throw new Error(await readApiErrorMessage(res, ATTENDANCE_MESSAGES.listFailed));
  return res.json();
}

/**
 * 対戦の日の出欠（調整さんから取り込んだ出欠表・アプリで作った出欠表のうち，その日の候補）．
 * 開いたとき（日付が決まったとき）に，その日の候補を含む出欠表を調整さんから自動で取り込み直す
 * （直前に取り込んだばかりの出欠表はサーバーが取り直さない）．
 * @param date - 対戦の日付（YYYY-MM-DD）．未確定（サーバー描画中）は null
 */
export function useAttendanceDay(date: string | null) {
  const [day, setDay] = useState<AttendanceDay | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 日付が変わるたびに増やす番号．取り込み直しを待つ間に日付が変わったら，前の日の結果を捨てる
  const dateVersionRef = useRef(0);

  useEffect(() => {
    dateVersionRef.current += 1;
    if (!date) return;
    let cancelled = false;
    // effect 専用の取得関数は effect 内に置く（SPEC_01「effect 内の同期 setState を避ける」）
    async function load(d: string) {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchAttendanceDay(d, 'auto');
        if (!cancelled) setDay(result);
      } catch (e) {
        if (!cancelled) setError(formatErrorMessage(e, ATTENDANCE_MESSAGES.listFailed));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load(date);
    return () => {
      cancelled = true;
    };
  }, [date]);

  const isAppOnly = day !== null && day.date === date && attendanceDaySource(day) === 'app';

  /**
   * 調整さんから最新を取り込み直す（「最新を取り込む」ボタン）．
   * その日の出欠表がアプリのものだけなら，調整さんへは取りに行かず保存済みの回答を読み直す（「読み直す」ボタン）
   * @returns 取り込み（読み直し）後の出欠．失敗したとき，待つ間に日付が変わったときは null（今の内容のまま）
   */
  const refresh = useCallback(async (): Promise<AttendanceDay | null> => {
    if (!date) return null;
    const dateVersion = dateVersionRef.current;
    const isCurrent = () => dateVersionRef.current === dateVersion;
    setRefreshing(true);
    setError(null);
    try {
      const result = await fetchAttendanceDay(date, isAppOnly ? 'none' : 'force');
      if (!isCurrent()) return null;
      setDay(result);
      return result;
    } catch (e) {
      if (isCurrent()) setError(formatErrorMessage(e, ATTENDANCE_MESSAGES.listFailed));
      return null;
    } finally {
      setRefreshing(false);
    }
  }, [date, isAppOnly]);

  return { day, loading, refreshing, error, refresh };
}
