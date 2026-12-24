import { NextResponse } from 'next/server';

import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { serverError } from '@/lib/api/response';

/**
 * 団体戦の DB 関数（create_team_match・update_team_match・update_team_match_if_unchanged）が RAISE するメッセージ → 応答．
 * API はペアを先に検証してから呼ぶため，ここに来るのは検証の後に他の操作でペアが変わった場合だけ
 */
const TEAM_MATCH_RPC_ERRORS: Record<string, { status: number; message: string }> = {
  team_match_pairs_conflict: { status: 409, message: TEAM_MATCH_MESSAGES.pairsChanged },
  team_match_changed: { status: 409, message: TEAM_MATCH_MESSAGES.changedByOthers },
  team_match_no_pairs: { status: 400, message: TEAM_MATCH_MESSAGES.noPairs },
};

/** 団体戦の DB 関数のエラーを応答に変換する（それ以外の DB エラーは内部情報のため 500 の定型文） */
export function teamMatchRpcErrorResponse(error: { message: string }): NextResponse {
  const known = TEAM_MATCH_RPC_ERRORS[error.message];
  if (known) {
    return NextResponse.json({ error: known.message }, { status: known.status });
  }
  return serverError(error);
}
