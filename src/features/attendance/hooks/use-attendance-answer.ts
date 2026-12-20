'use client';

import { useCallback, useState } from 'react';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { readApiErrorMessage } from '@/lib/api/client';
import type { PublicAttendanceSheet } from '@/types/attendance';
import type { AnswerInput } from '@/utils/attendance-choice';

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

  const reload = useCallback(async () => {
    const res = await fetch(endpoint, { cache: 'no-store' });
    if (res.ok) setSheet(await res.json());
  }, [endpoint]);

  /** 回答を送る．成功したら全員の回答を読み直す */
  const submit = useCallback(
    async (input: AnswerInput): Promise<boolean> => {
      setError(null);
      setSubmitting(true);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        if (!res.ok) {
          setError(await readApiErrorMessage(res, ATTENDANCE_MESSAGES.responseSaveFailed));
          return false;
        }
        await reload().catch(() => undefined);
        return true;
      } catch {
        setError(ATTENDANCE_MESSAGES.connectionFailed);
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [endpoint, reload],
  );

  return { sheet, submitting, error, submit, reload };
}
