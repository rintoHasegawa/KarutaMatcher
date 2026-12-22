import { NextResponse } from 'next/server';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { DATE_REQUIRED_MESSAGE } from '@/lib/api/match-validation';
import { INVALID_BODY_MESSAGE, INVALID_DATE_MESSAGE, isDateString } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';

/** 地球上で最も日付が早く進む地域（UTC+14）でも今日になっていない日付を先の日付とみなす */
const EARLIEST_TIMEZONE_OFFSET_MS = 14 * 60 * 60 * 1000;

/** 下書きの API が返す下書き（下書きがまだ無ければ version は 0，ほかは null） */
export type MatchDraftResponse = {
  version: number;
  date: string | null;
  state: unknown;
  updatedAt: string | null;
};

/**
 * 下書きの保存・確定のボディの expectedVersion・date を検証する（不正なら 400 で返すエラーメッセージ）．
 * 時計が進んだ端末が先の日付を書くと，他の端末もその日付の下書きを使い続けてしまうため，先の日付は拒否する
 */
export function parseDraftTarget(
  body: Record<string, unknown>,
  now: Date = new Date(),
): { expectedVersion: number; date: string } | string {
  const { expectedVersion, date } = body;
  if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    return INVALID_BODY_MESSAGE;
  }
  if (!date) return DATE_REQUIRED_MESSAGE;
  if (!isDateString(date)) return INVALID_DATE_MESSAGE;
  const latestToday = new Date(now.getTime() + EARLIEST_TIMEZONE_OFFSET_MS).toISOString().slice(0, 10);
  if (date > latestToday) return MATCH_DRAFT_MESSAGES.futureDate;
  return { expectedVersion, date };
}

/** 下書きの DB 関数（save_match_draft・commit_match_draft）が RAISE するメッセージ → 応答 */
const MATCH_DRAFT_RPC_ERRORS: Record<string, { status: number; message: string }> = {
  match_draft_conflict: { status: 409, message: MATCH_DRAFT_MESSAGES.changedByOthers },
  match_draft_no_pairs: { status: 400, message: MATCH_DRAFT_MESSAGES.noPairs },
  match_draft_forbidden: { status: 403, message: '権限がありません' },
};

/** 下書きの DB 関数のエラーを応答に変換する（それ以外の DB エラーは内部情報のため 500 の定型文） */
export function matchDraftRpcErrorResponse(error: { message: string }): NextResponse {
  const known = MATCH_DRAFT_RPC_ERRORS[error.message];
  if (known) {
    return NextResponse.json({ error: known.message }, { status: known.status });
  }
  return serverError(error);
}
