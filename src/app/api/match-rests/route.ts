import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, INVALID_DATE_MESSAGE, isDateString, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { fetchOrgPlayerRefs } from '@/lib/supabase/player';
import { applyDateRange } from '@/lib/supabase/query';
import { WRITE_ROLES } from '@/lib/auth/session';
import { MATCH_REST_CONFLICT_TARGET } from '@/constants/match';
import { isUuid } from '@/utils/uuid';

type RestTarget = { date: string; matchNo: number };

/**
 * PUT / DELETE 共通の (date, matchNo) 検証。
 * matchNo は match_no カラムと同じく正の整数のみ受理する（0・負数・非整数は
 * .eq('match_no', ...) が空振りして誤成功するため弾く）。
 * 検証を通れば正規化した値を、失敗すれば 400 レスポンスを返す。
 */
function parseRestTarget(body: Record<string, unknown>): RestTarget | NextResponse {
  const { date, matchNo } = body;

  if (!date || typeof date !== 'string') {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
  }

  // 存在しない日付を date 列に渡すと 500 になるため，形式と実在を確かめる
  if (!isDateString(date)) {
    return NextResponse.json({ error: INVALID_DATE_MESSAGE }, { status: 400 });
  }

  if (typeof matchNo !== 'number' || !Number.isInteger(matchNo) || matchNo < 1) {
    return NextResponse.json({ error: '試合番号が不正です' }, { status: 400 });
  }

  return { date, matchNo };
}


/** 休み履歴を取得する */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');

  const query = applyDateRange(
    supabase
      .from('match_rests')
      .select('player_id, date, match_no')
      .eq('org_id', session.orgId)
      .order('date', { ascending: false })
      .order('match_no', { ascending: false }),
    dateFrom,
  );

  const { data, error } = await query;

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(data);
}

/**
 * 指定した (date, matchNo) の休み選手を設定する。
 * ボディ: { date: string, matchNo: number, playerId: string }
 *
 * 休みは match_no 単位で高々 1 名という前提を UNIQUE(org_id, date, match_no) で
 * DB 制約に昇格させているため、単一 upsert（同じ試合に既存の休みがあれば置換、
 * 無ければ挿入）で処理する。delete → insert の 2 操作を避けることで、途中失敗で
 * 休みが消えたまま新規も入らない中途半端な状態（原子性違反）を防ぐ。
 */
export async function PUT(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const target = parseRestTarget(body);
  if (target instanceof NextResponse) return target;
  const { date, matchNo } = target;
  const { playerId } = body;

  if (!playerId || typeof playerId !== 'string') {
    return NextResponse.json({ error: '休み選手は必須です' }, { status: 400 });
  }

  // UUID の形でない ID は DB に問い合わせると 500 になるため、先に弾く
  if (!isUuid(playerId)) {
    return NextResponse.json({ error: '選手の指定が不正です' }, { status: 400 });
  }

  // 休み選手がこの会の削除されていない選手かを確かめる（RLS は所属するどの会の選手も通すため）
  const { players, error: playersError } = await fetchOrgPlayerRefs(supabase, session.orgId, [playerId]);

  if (playersError) {
    return serverError(playersError);
  }

  if (players.get(playerId)?.deleted !== false) {
    return NextResponse.json({ error: '選手の指定が不正です' }, { status: 400 });
  }

  // (org_id, date, match_no) の衝突時は既存行を置換する（1 試合 1 休み）
  const { error: upsertError } = await supabase.from('match_rests').upsert(
    {
      org_id: session.orgId,
      date,
      match_no: matchNo,
      player_id: playerId,
      updated_by: session.userId,
    },
    { onConflict: MATCH_REST_CONFLICT_TARGET },
  );

  if (upsertError) {
    return serverError(upsertError);
  }

  return NextResponse.json({ success: true });
}

/**
 * 指定した (date, matchNo) の休みを解除（削除）する。
 * ボディ: { date: string, matchNo: number }
 *
 * 休みを解除する場合と、試合を丸ごと削除して休みレコードのオーファン化を防ぐ場合に用いる。
 */
export async function DELETE(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const target = parseRestTarget(body);
  if (target instanceof NextResponse) return target;
  const { date, matchNo } = target;

  const { error } = await supabase
    .from('match_rests')
    .delete()
    .eq('org_id', session.orgId)
    .eq('date', date)
    .eq('match_no', matchNo);

  if (error) {
    return serverError(error);
  }

  return NextResponse.json({ success: true });
}
