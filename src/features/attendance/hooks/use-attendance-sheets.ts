'use client';

import { useCallback, useState } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { useAsyncResource } from '@/hooks/use-async-resource';
import type { AttendanceSheetSummary } from '@/types/attendance';

/** 出欠表の一覧と登録・削除・取り込み直し */
export function useAttendanceSheets() {
  const fetcher = useCallback(async (): Promise<AttendanceSheetSummary[]> => {
    const res = await apiFetch('/api/attendance-sheets');
    if (!res.ok) throw new Error(`status ${res.status}`);
    return res.json();
  }, []);
  const { data: sheets, loading, error, refetch } = useAsyncResource<AttendanceSheetSummary[]>(
    fetcher,
    [],
    ATTENDANCE_MESSAGES.listFailed,
  );
  // 操作の失敗は一覧の取得エラーと分けて持つ（一覧を消さずにメッセージだけ出す）
  const [actionError, setActionError] = useState<string | null>(null);
  // 取り込み中の出欠表 ID（登録中は 'new'）
  const [busyId, setBusyId] = useState<string | null>(null);

  /** 操作を 1 つずつ実行する．成功したら一覧を取り直す */
  const run = useCallback(
    async (id: string, request: () => Promise<Response>, fallback: string): Promise<boolean> => {
      setActionError(null);
      setBusyId(id);
      try {
        const res = await request();
        if (!res.ok) {
          setActionError(await readApiErrorMessage(res, fallback));
          return false;
        }
        await refetch();
        return true;
      } catch {
        setActionError(ATTENDANCE_MESSAGES.connectionFailed);
        return false;
      } finally {
        setBusyId(null);
      }
    },
    [refetch],
  );

  const register = useCallback(
    (url: string) =>
      run(
        'new',
        () =>
          apiFetch('/api/attendance-sheets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url }),
          }),
        ATTENDANCE_MESSAGES.saveFailed,
      ),
    [run],
  );

  const remove = useCallback(
    (id: string) =>
      run(id, () => apiFetch(`/api/attendance-sheets/${id}`, { method: 'DELETE' }), ATTENDANCE_MESSAGES.deleteFailed),
    [run],
  );

  const refresh = useCallback(
    (id: string) =>
      run(id, () => apiFetch(`/api/attendance-sheets/${id}/refresh`, { method: 'POST' }), ATTENDANCE_MESSAGES.fetchFailed),
    [run],
  );

  return { sheets, loading, error, actionError, busyId, register, remove, refresh };
}
