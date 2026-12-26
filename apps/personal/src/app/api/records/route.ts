import { NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';
import { loadPersonalRecords } from '@personal/lib/load-records';
import type { LoadRecordsResult } from '@personal/types/records';

/** 読み込みの結果ごとの HTTP ステータス */
const STATUS_CODES: Record<LoadRecordsResult['status'], number> = {
  ok: 200,
  'not-linked': 200,
  'signed-out': 401,
  error: 503,
};

/** ログインした本人の記録を返す（画面を開いたままの読み直しに使う．条件は受け取らない） */
export async function GET() {
  const result = await loadPersonalRecords(await createClient());
  return NextResponse.json(result, {
    status: STATUS_CODES[result.status],
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
