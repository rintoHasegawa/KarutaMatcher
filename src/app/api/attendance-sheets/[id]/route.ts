import { NextRequest, NextResponse } from 'next/server';

import {
  ATTENDANCE_MESSAGES,
  ATTENDANCE_SOURCE,
  attendanceAnswerPath,
  type AttendanceAnswer,
  type AttendanceSource,
} from '@/constants/attendance';
import { attendanceRpcErrorResponse } from '@/lib/api/attendance-error';
import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { ORG_SETTINGS_ROLES, WRITE_ROLES } from '@/lib/auth/session';
import { chouseisanSheetUrl } from '@/lib/chouseisan/url';
import { createAdminClient } from '@/lib/supabase/admin';
import { attendanceResponseStatus, loadAttendanceNameMatcher } from '@/lib/supabase/attendance';
import { saveAppAttendanceChoices } from '@/lib/supabase/attendance-app';
import type { AttendanceChoice, AttendanceSheetDetail } from '@/types/attendance';
import { parseAppSheetInput, parseExpectedAppSheet, sortAppAttendanceChoices } from '@/utils/attendance-choice';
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
    .select('id, source, source_hash, title, fetched_at')
    .eq('id', id)
    .eq('org_id', session.orgId)
    .maybeSingle();
  if (sheetError) return serverError(sheetError);
  if (!sheet) return notFound();

  const isApp = sheet.source === ATTENDANCE_SOURCE.APP;
  // 回答用 URL は editor 以上にだけ返す（RLS も editor 以上に限っている）
  const canSeeLink = isApp && WRITE_ROLES.includes(session.role);

  const [choicesRes, responsesRes, matcherRes, linkRes] = await Promise.all([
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
    canSeeLink
      ? supabase.from('attendance_answer_links').select('token').eq('sheet_id', id).eq('org_id', session.orgId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const error = choicesRes.error ?? responsesRes.error ?? matcherRes.error ?? linkRes.error;
  if (error) return serverError(error);
  const { match } = matcherRes;

  const choices: AttendanceChoice[] = (choicesRes.data ?? []).map((c) => ({
    id: c.id,
    position: c.position,
    label: c.label,
    date: c.date,
    timeLabel: c.time_label,
  }));

  const detail: AttendanceSheetDetail = {
    id: sheet.id,
    title: sheet.title,
    source: sheet.source as AttendanceSource,
    sourceUrl: sheet.source_hash ? chouseisanSheetUrl(sheet.source_hash) : null,
    fetchedAt: sheet.fetched_at,
    // 回答用 URL はアプリの出欠表だけが持つ（調整さんの出欠表には項目自体を付けない）
    ...(isApp ? { answerPath: linkRes.data ? attendanceAnswerPath(linkRes.data.token) : null } : {}),
    // アプリの出欠表は position を並べ替えないため，日付・時間帯の順に並べて返す
    choices: isApp ? sortAppAttendanceChoices(choices) : choices,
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

/**
 * アプリの出欠表の名前・候補を変更する（master 以上．Issue #274）．
 * ボディ: { title, choices: [{ id?, date, timeLabel? }] }（id のある候補は変更，無い候補は追加，載っていない候補は削除）．
 * expected（編集を始めたときの内容．{ title, choices: [{ id, date, timeLabel }] }）を付けると，今の名前・候補と違うとき
 * （ほかの人が先に変えていた）は何も変えずに 409 を返す．付けないと比べない（Issue #415）．
 * 候補を消すと，その候補への回答も消える．調整さんの出欠表は 400（調整さんで編集する）
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { session, audit } = auth;

  if (!isUuid(id)) return notFound();

  const body = await request.json().catch(() => null);
  const parsed = parseAppSheetInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: 400 });

  const { expected: rawExpected } = body as { expected?: unknown };
  const expected = rawExpected === undefined ? undefined : parseExpectedAppSheet(rawExpected);
  if (expected === null) return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });

  // 出欠表のかるた会・取り込み元は DB 関数が（id と org_id の両方で）確かめる
  const error = await saveAppAttendanceChoices(
    createAdminClient(audit),
    session.orgId,
    id,
    parsed.value.title,
    parsed.value.choices,
    expected,
  );
  if (error) return attendanceRpcErrorResponse(error);
  return NextResponse.json({ success: true });
}

/** 出欠表を削除する（master 以上．候補・回答・回答用 URL も消える．調整さん側の出欠表は消えない） */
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
