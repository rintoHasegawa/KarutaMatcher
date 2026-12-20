import { NextRequest, NextResponse } from 'next/server';

import { ATTENDANCE_MESSAGES, ATTENDANCE_SOURCE, attendanceAnswerPath } from '@/constants/attendance';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { generateAnswerToken, hashAnswerToken } from '@/lib/attendance/answer-token';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string }> };

function notFound() {
  return NextResponse.json({ error: ATTENDANCE_MESSAGES.notFound }, { status: 404 });
}

/**
 * 回答用 URL を発行し直す（master 以上．Issue #274）．
 * 新しいトークンに置き換えるため，前の URL は使えなくなる（URL が広まりすぎたときに使う）．
 * 応答: { answerPath: '/a/<トークン>' }．アプリの出欠表だけ（調整さんの出欠表は 400）
 */
export async function POST(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  if (!isUuid(id)) return notFound();

  const { data: sheet, error } = await supabase
    .from('attendance_sheets')
    .select('id, source')
    .eq('id', id)
    .eq('org_id', session.orgId)
    .maybeSingle();
  if (error) return serverError(error);
  if (!sheet) return notFound();
  if (sheet.source !== ATTENDANCE_SOURCE.APP) {
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.notAppSheet }, { status: 400 });
  }

  const token = generateAnswerToken();
  const { error: upsertError } = await supabase.from('attendance_answer_links').upsert(
    {
      sheet_id: id,
      org_id: session.orgId,
      token,
      token_hash: hashAnswerToken(token),
      created_by: session.userId,
      created_at: new Date().toISOString(),
    },
    { onConflict: 'sheet_id' },
  );
  if (upsertError) {
    console.error('Failed to issue attendance answer link:', upsertError);
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.linkFailed }, { status: 500 });
  }
  return NextResponse.json({ answerPath: attendanceAnswerPath(token) });
}
