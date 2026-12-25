'use client';

import { useCallback } from 'react';

import { apiFetch } from '@/lib/api/client';
import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { useAsyncResource } from '@/hooks/use-async-resource';
import type { AttendanceSheetSummary } from '@/types/attendance';
import type { AppChoiceInput } from '@/utils/attendance-choice';

import { jsonRequest, useAttendanceAction } from './use-attendance-action';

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
  // busyId は処理中の出欠表 ID（調整さんの登録中は 'new'，アプリの出欠表の作成中は 'new-app'）
  const { actionError, busyId, run } = useAttendanceAction(refetch);

  const register = useCallback(
    (url: string) =>
      run(
        'new',
        () => apiFetch('/api/attendance-sheets', jsonRequest('POST', { url })),
        ATTENDANCE_MESSAGES.saveFailed,
      ),
    [run],
  );

  /** アプリの出欠表を作る（回答用 URL も発行される．Issue #274） */
  const createApp = useCallback(
    (title: string, choices: AppChoiceInput[]) =>
      run(
        'new-app',
        () => apiFetch('/api/attendance-sheets', jsonRequest('POST', { source: 'app', title, choices })),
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
