import { NextResponse } from 'next/server';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { serverError } from '@/lib/api/response';

/**
 * 出欠の DB 関数（save_app_attendance_choices・save_attendance_response・apply_attendance_snapshot）が
 * RAISE するメッセージ → 応答．それ以外の DB エラーは内部情報のため 500 の定型文にする
 */
const ATTENDANCE_RPC_ERRORS: Record<string, { status: number; message: string }> = {
  attendance_sheet_not_found: { status: 404, message: ATTENDANCE_MESSAGES.notFound },
  attendance_sheet_not_app: { status: 400, message: ATTENDANCE_MESSAGES.notAppSheet },
  attendance_sheet_not_chouseisan: { status: 400, message: ATTENDANCE_MESSAGES.notChouseisanSheet },
  attendance_sheet_changed: { status: 409, message: ATTENDANCE_MESSAGES.sheetChanged },
  attendance_choice_not_found: { status: 409, message: ATTENDANCE_MESSAGES.choiceNotFound },
  attendance_choices_changed: { status: 409, message: ATTENDANCE_MESSAGES.choicesChanged },
  attendance_response_not_found: { status: 404, message: ATTENDANCE_MESSAGES.responseNotFound },
  attendance_name_taken: { status: 409, message: ATTENDANCE_MESSAGES.nameTaken },
  attendance_too_many_responses: { status: 400, message: ATTENDANCE_MESSAGES.tooManyResponses },
};

/** 出欠の DB 関数のエラーを応答に変換する */
export function attendanceRpcErrorResponse(error: { message: string }): NextResponse {
  // 対応表自身のキーだけを見る（toString 等の組み込みの名前を既知のエラーと取り違えない）
  const known = Object.hasOwn(ATTENDANCE_RPC_ERRORS, error.message) ? ATTENDANCE_RPC_ERRORS[error.message] : undefined;
  if (known) {
    return NextResponse.json({ error: known.message }, { status: known.status });
  }
  return serverError(error);
}
