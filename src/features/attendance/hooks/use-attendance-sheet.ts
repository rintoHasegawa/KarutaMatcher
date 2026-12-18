'use client';

import { useCallback, useState } from 'react';

import { apiFetch, readApiErrorMessage } from '@/lib/api/client';
import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { useAsyncResource } from '@/hooks/use-async-resource';
import type { AttendanceSheetDetail } from '@/types/attendance';

/** 出欠表 1 件の表示と取り込み直し */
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

  const refresh = useCallback(async (): Promise<boolean> => {
    setActionError(null);
    setBusy(true);
    try {
      const res = await apiFetch(`/api/attendance-sheets/${sheetId}/refresh`, { method: 'POST' });
      if (!res.ok) {
        setActionError(await readApiErrorMessage(res, ATTENDANCE_MESSAGES.fetchFailed));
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
  }, [refetch, sheetId]);

  return { sheet: data, loading, error, actionError, busy, refresh };
}
