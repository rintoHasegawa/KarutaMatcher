import { NextRequest, NextResponse } from 'next/server';

import {
  ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS,
  ATTENDANCE_MESSAGES,
  ATTENDANCE_SOURCE,
} from '@/constants/attendance';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { WRITE_ROLES } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { refreshAttendanceSheet } from '@/lib/supabase/attendance';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string }> };

function notFound() {
  return NextResponse.json({ error: ATTENDANCE_MESSAGES.notFound }, { status: 404 });
}

/**
 * 出欠表を調整さんから取り込み直す（editor 以上）．
 *
 * 取り込み直しは対戦決定画面（editor 以上）を開いたときにも行うため editor にも許す．
 * 取得先は登録済みのハッシュだけで利用者は変えられず，書き込みは RLS（master 以上）を通らない
 * service role で行う（ロールと出欠表のかるた会はここで確かめる）．
 * 調整さんにつながらないときは 502 等を返し，保存済みの内容は変えない．
 * 前回の取り込みから ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS が経っていないときは，
 * 連打・同時操作で調整さんへの取得が増えないよう取りに行かずに成功を返す（保存済みの内容が最新とみなせるため）
 */
export async function POST(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  if (!isUuid(id)) return notFound();

  const { data: sheet, error } = await supabase
    .from('attendance_sheets')
    .select('id, source, source_hash, created_at, fetched_at')
    .eq('id', id)
    .eq('org_id', session.orgId)
    .maybeSingle();
  if (error) return serverError(error);
  if (!sheet) return notFound();
  // アプリの出欠表（Issue #274）は取り込み元が無い
  if (sheet.source === ATTENDANCE_SOURCE.APP || !sheet.source_hash) {
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.notChouseisanSheet }, { status: 400 });
  }

  if (Date.now() - Date.parse(sheet.fetched_at) < ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS) {
    return NextResponse.json({ success: true });
  }

  const result = await refreshAttendanceSheet(createAdminClient(audit), session.orgId, {
    id: sheet.id,
    source_hash: sheet.source_hash,
    created_at: sheet.created_at,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.message }, { status: result.status });
  }
  return NextResponse.json({ success: true });
}
