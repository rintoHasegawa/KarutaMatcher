'use client';

import { useCallback, useState } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { useAsyncResource } from '@/hooks/use-async-resource';
import type { AttendanceSheetDetail } from '@/types/attendance';
import type { AnswerInput, AppChoiceInput } from '@/utils/attendance-choice';

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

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
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** 操作を 1 つずつ実行する．成功したら出欠表を取り直す */
  const run = useCallback(
    async (request: () => Promise<Response>, fallback: string): Promise<boolean> => {
      setActionError(null);
      setBusy(true);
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
        setBusy(false);
      }
    },
    [refetch],
  );

  const refresh = useCallback(
    () => run(() => apiFetch(`/api/attendance-sheets/${sheetId}/refresh`, { method: 'POST' }), ATTENDANCE_MESSAGES.fetchFailed),
    [run, sheetId],
  );

  /** アプリの出欠表の名前・候補を変える */
  const update = useCallback(
    (title: string, choices: AppChoiceInput[]) =>
      run(() => apiFetch(`/api/attendance-sheets/${sheetId}`, json('PATCH', { title, choices })), ATTENDANCE_MESSAGES.saveFailed),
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
        () => apiFetch(`/api/attendance-sheets/${sheetId}/responses/${responseId}`, json('PUT', input)),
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

  return { sheet: data, loading, error, actionError, busy, refresh, update, regenerateLink, saveResponse, deleteResponse };
}
