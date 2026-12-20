import { NextRequest, NextResponse } from 'next/server';

import { ATTENDANCE_MESSAGES, ATTENDANCE_SOURCE } from '@/constants/attendance';
import { attendanceRpcErrorResponse } from '@/lib/api/attendance-error';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { saveAttendanceAnswer } from '@/lib/supabase/attendance-app';
import { parseAnswerInput } from '@/utils/attendance-choice';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string; responseId: string }> };

function notFound() {
  return NextResponse.json({ error: ATTENDANCE_MESSAGES.responseNotFound }, { status: 404 });
}

/**
 * アプリの出欠表の回答を直す（master 以上．Issue #274）．
 * 回答用 URL は他人の名前でも回答できる（なりすましを防げない）ため，master がアプリ内で直せるようにする．
 * ボディ: { name, comment?, answers: { <候補 ID>: 0〜3 } }．名前を別の回答と同じにすると 409
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  const { id, responseId } = await params;
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { session, audit } = auth;

  if (!isUuid(id) || !isUuid(responseId)) return notFound();

  const body = await request.json().catch(() => null);
  const parsed = parseAnswerInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: 400 });

  // 出欠表のかるた会・取り込み元・回答の出欠表は DB 関数が確かめる
  const { error } = await saveAttendanceAnswer(createAdminClient(audit), session.orgId, id, responseId, parsed.value);
  if (error) return attendanceRpcErrorResponse(error);
  return NextResponse.json({ success: true });
}

/** アプリの出欠表の回答を消す（master 以上．調整さんの出欠表の回答は取り込み直すと戻るため 400） */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const { id, responseId } = await params;
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  if (!isUuid(id) || !isUuid(responseId)) return notFound();

  const { data: sheet, error: sheetError } = await supabase
    .from('attendance_sheets')
    .select('source')
    .eq('id', id)
    .eq('org_id', session.orgId)
    .maybeSingle();
  if (sheetError) return serverError(sheetError);
  if (!sheet) return NextResponse.json({ error: ATTENDANCE_MESSAGES.notFound }, { status: 404 });
  if (sheet.source !== ATTENDANCE_SOURCE.APP) {
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.notAppSheet }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('attendance_responses')
    .delete()
    .eq('id', responseId)
    .eq('sheet_id', id)
    .eq('org_id', session.orgId)
    .select('id');
  if (error) return serverError(error);
  if (!data || data.length === 0) return notFound();
  return NextResponse.json({ success: true });
}
