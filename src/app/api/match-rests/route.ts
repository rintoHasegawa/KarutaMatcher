import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { applyDateRange } from '@/lib/supabase/query';
import { WRITE_ROLES } from '@/lib/auth/session';

type RestTarget = { date: string; matchNo: number };

/**
 * PUT / DELETE 共通の (date, matchNo) 検証。
 * matchNo は match_no カラムと同じく正の整数のみ受理する（0・負数・非整数は
 * .eq('match_no', ...) が空振りして誤成功するため弾く）。
 * 検証を通れば正規化した値を、失敗すれば 400 レスポンスを返す。
 */
function parseRestTarget(body: unknown): RestTarget | NextResponse {
  const { date, matchNo } = (body ?? {}) as { date?: unknown; matchNo?: unknown };

  if (!date || typeof date !== 'string') {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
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
 * 休みは match_no 単位で高々 1 名という前提のため、既存の休みを一旦すべて削除してから
 * 新しい休みを 1 件挿入する（UNIQUE(org_id, date, match_no, player_id) の衝突も回避する）。
 */
export async function PUT(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = await request.json();
  const target = parseRestTarget(body);
  if (target instanceof NextResponse) return target;
  const { date, matchNo } = target;
  const { playerId } = body;

  if (!playerId || typeof playerId !== 'string') {
    return NextResponse.json({ error: '休み選手は必須です' }, { status: 400 });
  }

  // 既存の休みを削除してから登録することで「変更」を冪等に扱う
  const { error: deleteError } = await supabase
    .from('match_rests')
    .delete()
    .eq('org_id', session.orgId)
    .eq('date', date)
    .eq('match_no', matchNo);

  if (deleteError) {
    return serverError(deleteError);
  }

  const { error: insertError } = await supabase.from('match_rests').insert({
    org_id: session.orgId,
    date,
    match_no: matchNo,
    player_id: playerId,
    updated_by: session.userId,
  });

  if (insertError) {
    return serverError(insertError);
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

  const body = await request.json();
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
