import { NextResponse } from 'next/server';

import { AUDIT_MESSAGES } from '@/constants/audit';
import { serverError } from '@/lib/api/response';

/**
 * restore_audit_changes（DB 関数）が RAISE するメッセージ → 応答。
 * DB 関数は理由をメッセージ（restore_xxx）で返す。それ以外の DB エラーは内部情報のため 500 の定型文にする。
 */
const RESTORE_ERRORS: Record<string, { status: number; message: string }> = {
  restore_forbidden: { status: 403, message: '権限がありません' },
  restore_invalid_argument: { status: 400, message: AUDIT_MESSAGES.invalidRequest },
  restore_too_old: { status: 400, message: AUDIT_MESSAGES.restoreTooOld },
  restore_too_large: { status: 400, message: AUDIT_MESSAGES.restoreTooLarge },
  restore_stale: { status: 409, message: AUDIT_MESSAGES.restoreStale },
  restore_failed: { status: 409, message: AUDIT_MESSAGES.restoreRowsFailed },
};

/** 復元 API で DB 関数のエラーを応答に変換する */
export function restoreErrorResponse(error: { message: string }): NextResponse {
  const known = RESTORE_ERRORS[error.message];
  if (known) {
    return NextResponse.json({ error: known.message }, { status: known.status });
  }
  return serverError(error);
}
