import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

import { MEMBER_MESSAGES } from '@/constants/messages';
import { serverError } from '@/lib/api/response';
import type { Database } from '@/types/database';
import { isUuid } from '@/utils/uuid';

function errorResponse(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/**
 * メンバーに結びつける選手の指定を検証する（この会の，ゲストでも削除済みでもなく，
 * 他のメンバーに結びついていない選手であること）。
 * 同時操作ですり抜けた分は DB の制約が拒否する（{@link memberPlayerDbErrorResponse}）。
 *
 * @param userId - 結びつける相手（既にその選手に結びついているのは許す）。招待のときは null
 * @returns 問題があればエラーレスポンス，無ければ null
 */
export async function validateMemberPlayer(
  supabase: SupabaseClient<Database>,
  orgId: string,
  playerId: unknown,
  userId: string | null,
): Promise<NextResponse | null> {
  if (!isUuid(playerId)) return errorResponse(400, MEMBER_MESSAGES.invalidPlayer);

  const { data: player, error } = await supabase
    .from('players')
    .select('is_guest')
    .eq('id', playerId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) return serverError(error);
  if (!player || player.is_guest) return errorResponse(400, MEMBER_MESSAGES.invalidPlayer);

  const { data: linked, error: linkedError } = await supabase
    .from('memberships')
    .select('user_id')
    .eq('org_id', orgId)
    .eq('player_id', playerId)
    .maybeSingle();
  if (linkedError) return serverError(linkedError);
  if (linked && linked.user_id !== userId) return errorResponse(409, MEMBER_MESSAGES.playerTaken);

  return null;
}

/**
 * memberships への書き込みが選手の制約で拒否されたときの応答を返す（それ以外のエラーは null）。
 * 検証から書き込みまでの間に，他の人が同じ選手を結びつけた・選手を削除した場合に起きる。
 */
export function memberPlayerDbErrorResponse(error: { message: string }): NextResponse | null {
  if (error.message.includes('memberships_player_id_key')) {
    return errorResponse(409, MEMBER_MESSAGES.playerTaken);
  }
  if (
    error.message.includes('membership_player_not_selectable') ||
    error.message.includes('memberships_player_fkey')
  ) {
    return errorResponse(400, MEMBER_MESSAGES.invalidPlayer);
  }
  return null;
}
