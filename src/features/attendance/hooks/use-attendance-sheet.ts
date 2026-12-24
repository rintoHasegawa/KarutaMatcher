'use client';

import { useCallback } from 'react';

import { apiFetch } from '@/lib/api/client';
import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { useAsyncResource } from '@/hooks/use-async-resource';
import type { AttendanceSheetDetail } from '@/types/attendance';
import type { AnswerInput, AppChoiceInput } from '@/utils/attendance-choice';

import { jsonRequest, useAttendanceAction } from './use-attendance-action';

/** 出欠表 1 件の表示と取り込み直し（アプリの出欠表は編集・回答用 URL の発行し直し・回答の修正と削除） */
export function useAttendanceSheet(sheetId: string) {
  const fetcher = useCallback(async (): Promise<AttendanceSheetDetail | null> => {
    const res = await apiFetch(`/api/attendance-sheets/${sheetId}`);
    if (!res.ok) throw new Error('fetch failed');
    return res.json();
  }, [sheetId]);
  const { data, loading, error, refetch } = useAsyncResource<AttendanceSheetDetail | null>(
    fetcher,
    null,
    ATTENDANCE_MESSAGES.detailFailed,
  );
  const { actionError, busyId, run: runAction } = useAttendanceAction(refetch);
  const run = useCallback(
    (request: () => Promise<Response>, fallback: string) => runAction(sheetId, request, fallback),
    [runAction, sheetId],
  );

  const refresh = useCallback(
    () => run(() => apiFetch(`/api/attendance-sheets/${sheetId}/refresh`, { method: 'POST' }), ATTENDANCE_MESSAGES.fetchFailed),
    [run, sheetId],
  );

  /** アプリの出欠表の名前・候補を変える */
  const update = useCallback(
    (title: string, choices: AppChoiceInput[]) =>
      run(() => apiFetch(`/api/attendance-sheets/${sheetId}`, jsonRequest('PATCH', { title, choices })), ATTENDANCE_MESSAGES.saveFailed),
    [run, sheetId],
  );

  /** 回答用 URL を発行し直す（前の URL は使えなくなる） */
  const regenerateLink = useCallback(
    () => run(() => apiFetch(`/api/attendance-sheets/${sheetId}/answer-link`, { method: 'POST' }), ATTENDANCE_MESSAGES.linkFailed),
    [run, sheetId],
  );

  /** 回答を直す（master） */
  const saveResponse = useCallback(
    (responseId: string, input: AnswerInput) =>
      run(
        () => apiFetch(`/api/attendance-sheets/${sheetId}/responses/${responseId}`, jsonRequest('PUT', input)),
        ATTENDANCE_MESSAGES.responseSaveFailed,
      ),
    [run, sheetId],
  );

  /** 回答を消す（master） */
  const deleteResponse = useCallback(
    (responseId: string) =>
      run(
        () => apiFetch(`/api/attendance-sheets/${sheetId}/responses/${responseId}`, { method: 'DELETE' }),
        ATTENDANCE_MESSAGES.responseDeleteFailed,
      ),
    [run, sheetId],
  );

  return {
    sheet: data,
    loading,
    error,
    actionError,
    busy: busyId !== null,
    refresh,
    update,
    regenerateLink,
    saveResponse,
    deleteResponse,
  };
}
