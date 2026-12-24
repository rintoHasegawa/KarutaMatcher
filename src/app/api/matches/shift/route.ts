import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, INVALID_DATE_MESSAGE, isDateString, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { WRITE_ROLES } from '@/lib/auth/session';


/**
 * 指定日の試合番号を詰める（歯抜け解消）
 * ボディ: { date: string }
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
  const { date } = body;

  if (!date || typeof date !== 'string') {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
  }

  // 存在しない日付を date 列に渡すと 500 になるため，形式と実在を確かめる
  if (!isDateString(date)) {
    return NextResponse.json({ error: INVALID_DATE_MESSAGE }, { status: 400 });
  }

  // その日の全試合番号を昇順で取得（重複排除）
  const { data: rows, error: fetchError } = await supabase
    .from('matches')
    .select('id, match_no')
    .eq('org_id', session.orgId)
    .eq('date', date)
    .order('match_no', { ascending: true });

  if (fetchError) {
    return serverError(fetchError);
  }

  if (!rows || rows.length === 0) {
    return NextResponse.json({ success: true });
  }

  // 試合番号ごとにグループ化する（この順に 1 から振り直す）
  const matchNos = [...new Set(rows.map((r) => r.match_no))].sort((a, b) => a - b);

  // 対戦の無い試合番号に残った休みを削除（試合全体削除時の連動）．
  // 番号を詰めた後では，詰めた先に残った休みが UNIQUE 制約に衝突するか，別の試合の休みになるため，先に消す
  const { data: restRows, error: restFetchError } = await supabase
    .from('match_rests')
    .select('id, match_no')
    .eq('org_id', session.orgId)
    .eq('date', date);

  if (restFetchError) {
    return serverError(restFetchError);
  }

  const orphanIds = (restRows ?? []).filter((r) => !matchNos.includes(r.match_no)).map((r) => r.id);
  if (orphanIds.length > 0) {
    const { error: restDeleteError } = await supabase.from('match_rests').delete().in('id', orphanIds);

    if (restDeleteError) {
      return serverError(restDeleteError);
    }
  }

  for (let i = 0; i < matchNos.length; i++) {
    const oldNo = matchNos[i];
    const newNo = i + 1;
    if (oldNo === newNo) continue;

    const { error: updateError } = await supabase
      .from('matches')
      .update({ match_no: newNo })
      .eq('org_id', session.orgId)
      .eq('date', date)
      .eq('match_no', oldNo);

    if (updateError) {
      return serverError(updateError);
    }

    // match_rests の試合番号も連動して更新
    const { error: restUpdateError } = await supabase
      .from('match_rests')
      .update({ match_no: newNo })
      .eq('org_id', session.orgId)
      .eq('date', date)
      .eq('match_no', oldNo);

    if (restUpdateError) {
      return serverError(restUpdateError);
    }
  }

  return NextResponse.json({ success: true });
}
