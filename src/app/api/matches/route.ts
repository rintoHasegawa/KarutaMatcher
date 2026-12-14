import { NextRequest, NextResponse } from 'next/server';

import { authenticate, type AuthResult } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { fetchOrgPlayerRefs } from '@/lib/supabase/player';
import { applyDateRange } from '@/lib/supabase/query';
import { WRITE_ROLES } from '@/lib/auth/session';
import { MATCH_REST_CONFLICT_TARGET } from '@/constants/match';
import { isUuid } from '@/utils/uuid';

type PairInput = {
  player1Id: string;
  player2Id: string;
  player1Rank?: string;
  player2Rank?: string;
  note?: string;
};

/** ペアの選手 ID が UUID の形の文字列で指定されているか */
function hasPlayerIds(pair: unknown): pair is PairInput {
  if (!pair || typeof pair !== 'object') return false;
  const { player1Id, player2Id } = pair as Record<string, unknown>;
  return isUuid(player1Id) && isUuid(player2Id);
}

/**
 * 指定された試合番号以降の既存レコードを +1 ずらす（途中挿入対応）
 * 指定 matchNo の試合が存在する場合のみ実行し、matches と match_rests を連動させる
 */
async function shiftMatchNumbers(
  supabase: AuthResult['supabase'],
  orgId: string,
  date: string,
  matchNo: number,
): Promise<void> {
  const { data: existing } = await supabase
    .from('matches')
    .select('match_no')
    .eq('org_id', orgId)
    .eq('date', date)
    .eq('match_no', matchNo)
    .limit(1);

  if (!existing || existing.length === 0) return;

  const { data: toShift } = await supabase
    .from('matches')
    .select('id, match_no')
    .eq('org_id', orgId)
    .eq('date', date)
    .gte('match_no', matchNo)
    .order('match_no', { ascending: false });

  if (!toShift) return;

  // 大きい番号から順に +1 する（ユニーク制約違反を防ぐ）
  const affectedNos = [...new Set(toShift.map((r) => r.match_no))].sort((a, b) => b - a);

  for (const row of toShift) {
    await supabase
      .from('matches')
      .update({ match_no: row.match_no + 1 })
      .eq('id', row.id);
  }

  // match_rests も連動して +1 ずらす
  for (const oldNo of affectedNos) {
    await supabase
      .from('match_rests')
      .update({ match_no: oldNo + 1 })
      .eq('org_id', orgId)
      .eq('date', date)
      .eq('match_no', oldNo);
  }
}

/**
 * 対戦履歴を取得する（日付・試合番号の降順）．
 * 同じ試合の中のペアは並び順が決まらず読み込むたびに入れ替わりうるため，id で順序を固定する（Issue #165）
 */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');
  const dateTo = searchParams.get('date_to');

  const query = applyDateRange(
    supabase
      .from('matches')
      .select('*')
      .eq('org_id', session.orgId)
      .order('date', { ascending: false })
      .order('match_no', { ascending: false })
      .order('id', { ascending: true }),
    dateFrom,
    dateTo,
  );

  const { data, error } = await query;

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(data);
}

/**
 * 対戦データを一括保存する
 * ボディ: { date: string, matchNo: number, pairs: { player1Id, player2Id, note }[] }
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = await request.json();

  const { date, matchNo, pairs, shiftExisting, restPlayerId } = body;

  if (!date || typeof date !== 'string') {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
  }

  if (!matchNo || typeof matchNo !== 'number' || matchNo < 1) {
    return NextResponse.json({ error: '試合番号が不正です' }, { status: 400 });
  }

  if (!Array.isArray(pairs) || pairs.length === 0) {
    return NextResponse.json({ error: 'ペアデータは必須です' }, { status: 400 });
  }

  if (!pairs.every(hasPlayerIds)) {
    return NextResponse.json({ error: '選手の指定が不正です' }, { status: 400 });
  }

  // 休み選手は任意。指定されていれば UUID の形に限る（DB に渡すと 500 になるため）
  // 未指定（undefined・null・空文字）は休みなし．それ以外は UUID の形でなければ不正
  const hasRest = restPlayerId !== undefined && restPlayerId !== null && restPlayerId !== '';
  if (hasRest && !isUuid(restPlayerId)) {
    return NextResponse.json({ error: '選手の指定が不正です' }, { status: 400 });
  }

  const restId = hasRest ? (restPlayerId as string) : null;

  // 参照する選手（ペア・休み）が全てこの会の削除されていない選手かを、書き込み
  // （繰り下げ・一括作成）より前に確かめる。RLS は所属するどの会の選手も通すため、
  // 別の会の選手 ID を送ると別の会の選手を参照する対戦が作られてしまう。
  // 同じ問い合わせで、ペイロードに無い級の補完も兼ねる
  const referencedIds = pairs.flatMap((pair) => [pair.player1Id, pair.player2Id]);
  if (restId) referencedIds.push(restId);

  const { players, error: playersError } = await fetchOrgPlayerRefs(
    supabase,
    session.orgId,
    referencedIds,
  );

  if (playersError) {
    return serverError(playersError);
  }

  if (!referencedIds.every((id) => players.get(id)?.deleted === false)) {
    return NextResponse.json({ error: '選手の指定が不正です' }, { status: 400 });
  }

  // 明示的に要求された場合のみ、途中挿入のため既存レコードの試合番号をずらす
  if (shiftExisting) {
    await shiftMatchNumbers(supabase, session.orgId, date, matchNo);
  }

  // player1Rank / player2Rank がペイロードに含まれない場合、サーバー側で取得した級を使う
  const inserts = pairs.map((pair) => ({
    org_id: session.orgId,
    date,
    match_no: matchNo,
    player1_id: pair.player1Id,
    player2_id: pair.player2Id,
    player1_rank: pair.player1Rank ?? players.get(pair.player1Id)?.rank ?? 'F',
    player2_rank: pair.player2Rank ?? players.get(pair.player2Id)?.rank ?? 'F',
    note: pair.note ?? '',
    updated_by: session.userId,
  }));

  const { data, error } = await supabase.from('matches').insert(inserts).select('*');

  if (error) {
    return serverError(error);
  }

  // 休み選手を記録する。UNIQUE(org_id, date, match_no) 制約下では、途中挿入で
  // 同一試合番号に既存の休みが残っていると insert が衝突するため upsert で置換する。
  if (restId) {
    const { error: restError } = await supabase.from('match_rests').upsert(
      {
        org_id: session.orgId,
        date,
        match_no: matchNo,
        player_id: restId,
        updated_by: session.userId,
      },
      { onConflict: MATCH_REST_CONFLICT_TARGET },
    );

    if (restError) {
      return serverError(restError);
    }
  }

  return NextResponse.json(data, { status: 201 });
}
