'use client';

import { useCallback, useState } from 'react';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { readApiErrorMessage } from '@/lib/api/client';
import type { PublicAttendanceSheet } from '@/types/attendance';
import type { AnswerInput } from '@/utils/attendance-choice';
import { normalizeAttendanceName } from '@/utils/attendance-name';

/**
 * 回答を送った結果．
 * - saved: 保存した
 * - response_gone: 直していた回答が消されていた（新しい回答として送り直せる）
 * - failed: そのほかの失敗
 */
export type AnswerSubmitResult = 'saved' | 'response_gone' | 'failed';

/**
 * 回答用ページ（ログイン不要）の出欠表と回答の送信．
 * かるた会に属さない人も使うため，かるた会 ID を付ける apiFetch ではなく fetch で送る
 * @param token - 回答用 URL のトークン
 * @param initialSheet - サーバーで読んだ出欠表
 */
export function useAttendanceAnswer(token: string, initialSheet: PublicAttendanceSheet) {
  const [sheet, setSheet] = useState(initialSheet);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const endpoint = `/api/attendance-answer/${encodeURIComponent(token)}`;

  /** 読み直した出欠表を返す（読み直せなければ null） */
  const reload = useCallback(async (): Promise<PublicAttendanceSheet | null> => {
    try {
      const res = await fetch(endpoint, { cache: 'no-store' });
      if (!res.ok) return null;
      const latest: PublicAttendanceSheet = await res.json();
      setSheet(latest);
      return latest;
    } catch (e) {
      // 読み直せなくても回答の結果は変わらないため，今の表示を残す
      console.error('Failed to reload attendance sheet:', e);
      return null;
    }
  }, [endpoint]);

  /**
   * 回答を送る．成功したら全員の回答を読み直す
   * @param responseId - 直している回答（新しい回答は null）
   */
  const submit = useCallback(
    async (input: AnswerInput, responseId: string | null): Promise<AnswerSubmitResult> => {
      setError(null);
      setSubmitting(true);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(responseId === null ? input : { ...input, responseId }),
        });
        if (!res.ok) {
          const message = await readApiErrorMessage(res, ATTENDANCE_MESSAGES.responseSaveFailed);
          // どちらも表が古いので読み直す（同じ名前の回答を，表から選んで直せるようにする）
          if (message === ATTENDANCE_MESSAGES.nameTaken) {
            setError(ATTENDANCE_MESSAGES.answerNameTaken(input.name));
            await reload();
            return 'failed';
          }
          if (message === ATTENDANCE_MESSAGES.responseNotFound) {
            const latest = await reload();
            const nameKey = normalizeAttendanceName(input.name);
            // 新しい回答にすると同じ名前の回答を上書きするため，ほかの人の回答がある名前のままでは切り替えない
            if (latest?.responses.some((r) => normalizeAttendanceName(r.name) === nameKey)) {
              setError(ATTENDANCE_MESSAGES.answerNameTaken(input.name));
              return 'failed';
            }
            // 読み直せず同じ名前の回答の有無が分からないときも切り替えない（送り直すと，もう一度ここで確かめる）
            if (!latest) {
              setError(ATTENDANCE_MESSAGES.answerGoneReloadFailed);
              return 'failed';
            }
            setError(ATTENDANCE_MESSAGES.answerGone);
            return 'response_gone';
          }
          setError(message);
          return 'failed';
        }
        await reload();
        return 'saved';
      } catch {
        setError(ATTENDANCE_MESSAGES.connectionFailed);
        return 'failed';
      } finally {
        setSubmitting(false);
      }
    },
    [endpoint, reload],
  );

  /** エラーの表示を消す（別の回答を開いたとき） */
  const clearError = useCallback(() => setError(null), []);

  return { sheet, submitting, error, clearError, submit, reload };
}
