'use client';

import { useCallback, useState } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { useAsyncResource } from '@/hooks/use-async-resource';
import type { AttendanceSheetSummary } from '@/types/attendance';
import type { AppChoiceInput } from '@/utils/attendance-choice';

/** 出欠表の一覧と登録・作成・削除・取り込み直し */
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
  // 取り込み中の出欠表 ID（調整さんの登録中は 'new'，アプリの出欠表の作成中は 'new-app'）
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

  /** アプリの出欠表を作る（回答用 URL も発行される．Issue #274） */
  const createApp = useCallback(
    (title: string, choices: AppChoiceInput[]) =>
      run(
        'new-app',
        () =>
          apiFetch('/api/attendance-sheets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: 'app', title, choices }),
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

  return { sheets, loading, error, actionError, busyId, register, createApp, remove, refresh };
}
