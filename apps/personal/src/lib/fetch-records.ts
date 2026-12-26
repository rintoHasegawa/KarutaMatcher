import { RECORDS_API_PATH } from '@personal/constants/routes';
import { REFRESH_TIMEOUT_MS } from '@personal/constants/records';
import type { LoadRecordsResult } from '@personal/types/records';

const STATUSES: readonly unknown[] = ['ok', 'not-linked', 'signed-out', 'error'];

function isLoadRecordsResult(value: unknown): value is LoadRecordsResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    STATUSES.includes(value.status)
  );
}

/**
 * 記録を読み直す．
 * router.refresh() は，通信に失敗するとページごと読み直しに切り替わり，圏外では表示中の成績が消えるため使わない．
 * 圏外・時間切れ・公衆 Wi-Fi の認証画面が返ってきたときなど，記録を受け取れなければすべて error を返す（例外は投げない）
 */
export async function fetchRecords(): Promise<LoadRecordsResult> {
  try {
    const response = await fetch(RECORDS_API_PATH, {
      cache: 'no-store',
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    });
    const body: unknown = await response.json();
    return isLoadRecordsResult(body) ? body : { status: 'error' };
  } catch (error) {
    console.warn('Failed to refresh records:', error);
    return { status: 'error' };
  }
}
