import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import type { AuthResult } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { fetchOrgPlayerRefs } from '@/lib/supabase/player';
import { deleteTeamMatchIfEmpty } from '@/lib/supabase/team-match';
import { WRITE_ROLES } from '@/lib/auth/session';
import { MAX_CARD_DIFF } from '@/constants/match';
import type { TablesUpdate } from '@/types/database';
import { isUuid } from '@/utils/uuid';


type RouteParams = { params: Promise<{ id: string }> };

const INVALID_PLAYER_MESSAGE = '選手の指定が不正です';
const NOT_FOUND_MESSAGE = '対戦データが見つかりません';
const SWAP_CONFLICT_MESSAGE = '対戦データが他の操作で変更されました。読み込み直してください';
const INVALID_CARD_DIFF_MESSAGE = `枚数差は0〜${MAX_CARD_DIFF}の整数で入力してください`;

/** 枚数差は未記録（null）か 0〜MAX_CARD_DIFF の整数（画面の入力検証と同じ範囲） */
function isValidCardDiff(value: unknown): boolean {
  return value === null || (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_CARD_DIFF);
}

/**
 * 対戦の左右（player1 と player2）を，対戦時の級ごと入れ替える。
 * 勝者・枚数差・備考・団体戦の所属は変えない。選手は既にこの対戦の選手のため，会の選手かの確認は要らない。
 * 読んだ時点の左右のままの場合だけ更新し，同時に入れ替えが走っても二重に入れ替わらないようにする
 */
async function swapSides(
  supabase: AuthResult['supabase'],
  session: AuthResult['session'],
  id: string,
) {
  const { data: current, error: fetchError } = await supabase
    .from('matches')
    .select('player1_id, player2_id, player1_rank, player2_rank')
    .eq('id', id)
    .eq('org_id', session.orgId)
    .maybeSingle();

  if (fetchError) {
    return serverError(fetchError);
  }
  if (!current) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const { data, error } = await supabase
    .from('matches')
    .update({
      player1_id: current.player2_id,
      player2_id: current.player1_id,
      player1_rank: current.player2_rank,
      player2_rank: current.player1_rank,
      updated_by: session.userId,
    })
    .eq('id', id)
    .eq('org_id', session.orgId)
    .eq('player1_id', current.player1_id)
    .eq('player2_id', current.player2_id)
    .select('*')
    .maybeSingle();

  if (error) {
    return serverError(error);
  }
  // 読んだ後に削除・変更された
  if (!data) {
    return NextResponse.json({ error: SWAP_CONFLICT_MESSAGE }, { status: 409 });
  }

  return NextResponse.json(data);
}

/** 対戦結果を更新する（勝者・枚数差）。swap_sides: true で左右を対戦時の級ごと入れ替える */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しない対戦として 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const body = await request.json();

  const { winner_id, card_diff, note, player1_id, player2_id, swap_sides } = body;

  // 左右の入れ替え（団体戦でどちらのチームの選手かを直す）は，対戦時の級ごと入れ替える専用の指定。
  // 他の項目の更新とは併用できない（併用されたら黙って捨てずに 400）
  if (swap_sides !== undefined) {
    const others = [winner_id, card_diff, note, player1_id, player2_id];
    if (swap_sides !== true || others.some((v) => v !== undefined)) {
      return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
    }
    return swapSides(supabase, session, id);
  }

  // 選手 ID は指定するなら UUID の形の文字列。勝者は未記録に戻す null も受け付ける
  if (
    (player1_id !== undefined && !isUuid(player1_id)) ||
    (player2_id !== undefined && !isUuid(player2_id)) ||
    (winner_id !== undefined && winner_id !== null && !isUuid(winner_id))
  ) {
    return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
  }

  if (card_diff !== undefined && !isValidCardDiff(card_diff)) {
    return NextResponse.json({ error: INVALID_CARD_DIFF_MESSAGE }, { status: 400 });
  }

  // 勝者はその対戦の（更新後の）選手のどちらかに限る（統計は勝者を対戦者の一方として数えるため）。
  // 両方の選手を同時に指定したときはここで確かめ，それ以外は更新後も残る側の選手を更新の条件にする
  // （読んでから更新する間に選手が変わっても，対戦者でない勝者を書き込まない）
  const winnerToCheck = isUuid(winner_id) && winner_id !== player1_id && winner_id !== player2_id ? winner_id : null;
  if (winnerToCheck && player1_id !== undefined && player2_id !== undefined) {
    return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
  }

  const updateData: TablesUpdate<'matches'> = { updated_by: session.userId };
  if (winner_id !== undefined) updateData.winner_id = winner_id;
  if (card_diff !== undefined) updateData.card_diff = card_diff;
  if (note !== undefined) updateData.note = note;
  if (player1_id !== undefined) updateData.player1_id = player1_id;
  if (player2_id !== undefined) updateData.player2_id = player2_id;

  if (Object.keys(updateData).length <= 1) {
    return NextResponse.json({ error: '更新するフィールドがありません' }, { status: 400 });
  }

  // 参照する選手（対戦者・勝者）が全てこの会の選手かを、更新より前に確かめる
  // （RLS は所属するどの会の選手も通すため）。既存の対戦の編集では、後から削除された
  // 選手の入れ替えや結果の再保存があるため、削除済みの選手は許す。
  // 同じ問い合わせで、選手が変更された場合の対戦時の級の更新も兼ねる
  const referencedIds = [player1_id, player2_id, winner_id].filter(isUuid);

  const { players, error: playersError } = await fetchOrgPlayerRefs(
    supabase,
    session.orgId,
    referencedIds,
  );

  if (playersError) {
    return serverError(playersError);
  }

  if (!referencedIds.every((playerId) => players.has(playerId))) {
    return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
  }

  if (player1_id) updateData.player1_rank = players.get(player1_id)?.rank;
  if (player2_id) updateData.player2_rank = players.get(player2_id)?.rank;

  let query = supabase.from('matches').update(updateData).eq('id', id).eq('org_id', session.orgId);
  if (winnerToCheck) {
    if (player1_id !== undefined) query = query.eq('player2_id', winnerToCheck);
    else if (player2_id !== undefined) query = query.eq('player1_id', winnerToCheck);
    else query = query.or(`player1_id.eq.${winnerToCheck},player2_id.eq.${winnerToCheck}`);
  }
  const { data, error } = await query.select('*').maybeSingle();

  if (error) {
    return serverError(error);
  }

  if (!data) {
    // 勝者の条件で 0 件になったのか，対戦が無いのかを見分ける
    if (winnerToCheck) {
      const { data: existing, error: existsError } = await supabase
        .from('matches')
        .select('id')
        .eq('id', id)
        .eq('org_id', session.orgId)
        .maybeSingle();
      if (existsError) {
        return serverError(existsError);
      }
      if (existing) {
        return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
      }
    }
    // 0 件（別の会の対戦・存在しない）は 404
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  return NextResponse.json(data);
}

/** 対戦データを削除する（団体戦の最後のペアを消したときは，空になった団体戦も消す） */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const { data, error } = await supabase
    .from('matches')
    .delete()
    .eq('id', id)
    .eq('org_id', session.orgId)
    .select('id, team_match_id');

  if (error) {
    return serverError(error);
  }

  // 0 件（別の会の対戦・存在しない）は 404
  if (!data || data.length === 0) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const teamMatchId = data[0].team_match_id;
  if (teamMatchId) {
    const teamError = await deleteTeamMatchIfEmpty(supabase, session.orgId, teamMatchId);
    if (teamError) {
      return serverError(teamError);
    }
  }

  return NextResponse.json({ success: true });
}
