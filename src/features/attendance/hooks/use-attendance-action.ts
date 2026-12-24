'use client';

import { useCallback, useState } from 'react';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { readApiErrorMessage } from '@/lib/api/client';

/** JSON の本文を送る fetch のオプションを作る */
export function jsonRequest(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

/**
 * 出欠表の操作（送信 → 成功したら取り直し）の実行と，処理中・失敗の状態．
 * 操作の失敗は取得のエラーと分けて持つ（表示中の内容を消さずにメッセージだけ出す）
 * @param refetch - 操作が成功した後に取り直す関数（参照安定であること）
 */
export function useAttendanceAction(refetch: () => Promise<void>) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  /**
   * 操作を実行する
   * @param id - 処理中の間 busyId に入れる，操作の対象の ID
   * @param request - 送信する関数
   * @param fallback - API のエラーメッセージが無いときに出す文言
   * @returns 操作が成功したか（取り直しの成否は含まない）
   */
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

  return { actionError, busyId, run };
}
