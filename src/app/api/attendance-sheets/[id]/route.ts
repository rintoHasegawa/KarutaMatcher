import { NextRequest, NextResponse } from 'next/server';

import { ATTENDANCE_MESSAGES, type AttendanceAnswer } from '@/constants/attendance';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';
import { chouseisanSheetUrl } from '@/lib/chouseisan/url';
import { attendanceResponseStatus, loadAttendanceNameMatcher } from '@/lib/supabase/attendance';
import type { AttendanceSheetDetail } from '@/types/attendance';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string }> };

function notFound() {
  return NextResponse.json({ error: ATTENDANCE_MESSAGES.notFound }, { status: 404 });
}

/** 出欠表の詳細（候補 × 回答者の表．閲覧はかるた会の全メンバー） */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  if (!isUuid(id)) return notFound();

  const { data: sheet, error: sheetError } = await supabase
    .from('attendance_sheets')
    .select('id, source_hash, title, fetched_at')
    .eq('id', id)
    .eq('org_id', session.orgId)
    .maybeSingle();
  if (sheetError) return serverError(sheetError);
  if (!sheet) return notFound();

  const [choicesRes, responsesRes, matcherRes] = await Promise.all([
    supabase
      .from('attendance_choices')
      .select('id, position, label, date, time_label')
      .eq('org_id', session.orgId)
      .eq('sheet_id', id)
      .order('position', { ascending: true }),
    supabase
      .from('attendance_responses')
      .select('id, name, comment, answers, player_id')
      .eq('org_id', session.orgId)
      .eq('sheet_id', id)
      .order('position', { ascending: true }),
    loadAttendanceNameMatcher(supabase, session.orgId),
  ]);
  const error = choicesRes.error ?? responsesRes.error ?? matcherRes.error;
  if (error) return serverError(error);
  const { match } = matcherRes;

  const detail: AttendanceSheetDetail = {
    id: sheet.id,
    title: sheet.title,
    sourceUrl: chouseisanSheetUrl(sheet.source_hash),
    fetchedAt: sheet.fetched_at,
    choices: (choicesRes.data ?? []).map((c) => ({
      id: c.id,
      position: c.position,
      label: c.label,
      date: c.date,
      timeLabel: c.time_label,
    })),
    responses: (responsesRes.data ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      comment: r.comment,
      answers: r.answers as AttendanceAnswer[],
      playerId: r.player_id,
      status: attendanceResponseStatus(r.player_id, r.name, match),
    })),
  };
  return NextResponse.json(detail);
}

/** 出欠表を削除する（master 以上．候補・回答も消える．調整さん側の出欠表は消えない） */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  if (!isUuid(id)) return notFound();

  const { data, error } = await supabase
    .from('attendance_sheets')
    .delete()
    .eq('id', id)
    .eq('org_id', session.orgId)
    .select('id');
  if (error) return serverError(error);
  if (!data || data.length === 0) return notFound();

  return NextResponse.json({ success: true });
}
