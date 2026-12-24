import { NextResponse } from 'next/server';

import { serverError } from '@/lib/api/response';

/** 1 回の保存で受け付ける対戦の数の上限（1 試合のペアの数として十分に大きい値） */
export const MAX_MATCHES_PER_SAVE = 200;

/** 対戦の保存の DB 関数（save_match_results・save_match_pairings）のエラーを応答に変換する */
export function matchSaveRpcErrorResponse(error: { message: string }): NextResponse {
  if (error.message === 'match_save_forbidden') {
    return NextResponse.json({ error: '権限がありません' }, { status: 403 });
  }
  return serverError(error);
}
