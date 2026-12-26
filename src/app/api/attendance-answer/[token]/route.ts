import { NextRequest, NextResponse } from 'next/server';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { attendanceRpcErrorResponse } from '@/lib/api/attendance-error';
import { serverError } from '@/lib/api/response';
import { isAnswerToken } from '@/lib/attendance/answer-token';
import { createAdminClient } from '@/lib/supabase/admin';
import { findAnswerLinkTarget, loadPublicAttendanceSheet, saveAttendanceAnswer } from '@/lib/supabase/attendance-app';
import { parseAnswerInput } from '@/utils/attendance-choice';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ token: string }> };

/** 応答をキャッシュさせない（回答・トークンの有無は変わるため） */
const NO_STORE = { 'Cache-Control': 'no-store' };

function linkNotFound() {
  return NextResponse.json({ error: ATTENDANCE_MESSAGES.answerLinkNotFound }, { status: 404, headers: NO_STORE });
}

/**
 * 回答用 URL の出欠表（ログイン不要．Issue #274）．
 * かるた会名・出欠表の名前・候補・全員の回答・選手の名前だけを返す（回答のあとの再表示に使う）．
 * 知らないトークン・作り直した後の古いトークンは 404
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const { token } = await params;
  if (!isAnswerToken(token)) return linkNotFound();

  const admin = createAdminClient();
  const { target, error } = await findAnswerLinkTarget(admin, token);
  if (error) return serverError(error);
  if (!target) return linkNotFound();

  const { sheet, error: loadError } = await loadPublicAttendanceSheet(admin, target);
  if (loadError) return serverError(loadError);
  if (!sheet) return linkNotFound();
  return NextResponse.json(sheet, { headers: NO_STORE });
}

/**
 * 回答用 URL から回答する（ログイン不要．Issue #274）．
 * ボディ: { name, comment?, answers: { <候補 ID>: 0〜3 }, responseId? }
 *
 * anon 向けの RLS ポリシーは持たず，ここでトークンを確かめてから service role で書く
 * （SPEC_02「認証不要な公開エンドポイント」）．同じ名前の回答があれば上書きする（調整さんと同じ）．
 * responseId（表の名前を押して直している回答）があれば，名前を変えてもその回答を書き換える（Issue #415）．
 * 変えた名前の回答がほかにあれば 409，その回答がもう無ければ 404．
 * 変更履歴の操作者は無し（「システム」）になる．回答の画面を開いた後に候補が変わっていたら 409
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const { token } = await params;
  if (!isAnswerToken(token)) return linkNotFound();

  const body = await request.json().catch(() => null);
  const parsed = parseAnswerInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: 400, headers: NO_STORE });

  const { responseId } = body as { responseId?: unknown };
  if (responseId !== undefined && !isUuid(responseId)) {
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.invalidAnswers }, { status: 400, headers: NO_STORE });
  }

  const admin = createAdminClient();
  const { target, error } = await findAnswerLinkTarget(admin, token);
  if (error) return serverError(error);
  if (!target) return linkNotFound();

  // 回答がこの出欠表のものかは DB 関数が確かめる
  const { error: saveError } = await saveAttendanceAnswer(
    admin,
    target.orgId,
    target.sheetId,
    responseId ?? null,
    parsed.value,
  );
  if (saveError) return attendanceRpcErrorResponse(saveError);
  return NextResponse.json({ success: true }, { headers: NO_STORE });
}
