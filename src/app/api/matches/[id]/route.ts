import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import type { AuthResult } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { deleteTeamMatchIfEmpty } from '@/lib/supabase/team-match';
import { WRITE_ROLES } from '@/lib/auth/session';
import { isUuid } from '@/utils/uuid';


type RouteParams = { params: Promise<{ id: string }> };

const NOT_FOUND_MESSAGE = '対戦データが見つかりません';
const SWAP_CONFLICT_MESSAGE = '対戦データが他の操作で変更されました。読み込み直してください';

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

/**
 * 対戦の左右を対戦時の級ごと入れ替える（団体戦でどちらのチームの選手かを直す）。ボディは { swap_sides: true } だけ。
 * 結果・組み合わせの保存は，ほかの人の保存との衝突を検知する PUT /api/matches/results・/pairings で行う
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しない対戦として 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  // 受け付けるのは { swap_sides: true } だけ（他の項目は黙って捨てずに 400）
  if (body.swap_sides !== true || Object.keys(body).length !== 1) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  return swapSides(supabase, session, id);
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
