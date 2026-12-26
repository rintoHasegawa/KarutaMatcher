'use client';

import { useCallback } from 'react';

import { apiFetch } from '@/lib/api/client';
import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { useAsyncResource } from '@/hooks/use-async-resource';
import type { AttendanceSheetDetail } from '@/types/attendance';
import type { AnswerInput, AppChoiceInput, AppSheetSnapshot } from '@/utils/attendance-choice';

import { jsonRequest, useAttendanceAction } from './use-attendance-action';

/**
 * アプリの出欠表の名前・候補を保存した結果．
 * - conflict: ほかの人が先に変えていたため保存しなかった（latest は読み直した今の内容）
 * - failed: そのほかの失敗（理由は actionError）
 */
export type AppSheetUpdateResult =
  | { kind: 'saved' }
  | { kind: 'conflict'; latest: AttendanceSheetDetail }
  | { kind: 'failed' };

/** 出欠表 1 件の表示と取り込み直し（アプリの出欠表は編集・回答用 URL の発行し直し・回答の修正と削除） */
export function useAttendanceSheet(sheetId: string) {
  const fetcher = useCallback(async (): Promise<AttendanceSheetDetail | null> => {
    const res = await apiFetch(`/api/attendance-sheets/${sheetId}`);
    if (!res.ok) throw new Error('fetch failed');
    return res.json();
  }, [sheetId]);
  const { data, setData, loading, error, refetch, discardPending } = useAsyncResource<AttendanceSheetDetail | null>(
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

  /**
   * アプリの出欠表の名前・候補を変える
   * @param expected - 編集を始めたときの内容（今の内容と違えば API が止める）
   */
  const update = useCallback(
    async (title: string, choices: AppChoiceInput[], expected: AppSheetSnapshot): Promise<AppSheetUpdateResult> => {
      const conflict: { latest: AttendanceSheetDetail | null } = { latest: null };
      const saved = await runAction(
        sheetId,
        () => apiFetch(`/api/attendance-sheets/${sheetId}`, jsonRequest('PATCH', { title, choices, expected })),
        ATTENDANCE_MESSAGES.saveFailed,
        async () => {
          try {
            conflict.latest = await fetcher();
          } catch (e) {
            console.error('Failed to reload attendance sheet after conflict:', e);
          }
          if (!conflict.latest) return ATTENDANCE_MESSAGES.sheetChangedReloadFailed;
          discardPending();
          setData(conflict.latest);
          return null;
        },
      );
      if (saved) return { kind: 'saved' };
      return conflict.latest ? { kind: 'conflict', latest: conflict.latest } : { kind: 'failed' };
    },
    [runAction, sheetId, fetcher, discardPending, setData],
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
