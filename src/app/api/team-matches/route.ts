import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, INVALID_DATE_MESSAGE, isDateString, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { WRITE_ROLES } from '@/lib/auth/session';
import { applyDateRange } from '@/lib/supabase/query';
import { checkTeamPairs } from '@/lib/supabase/team-match';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { normalizeTeamName } from '@/utils/team-match';

/** 団体戦を取得する（日付の降順・作成順．date_from / date_to で絞り込める） */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { searchParams } = request.nextUrl;

  const query = applyDateRange(
    supabase
      .from('team_matches')
      .select('id, date, team1_name, team2_name, created_at')
      .eq('org_id', session.orgId)
      .order('date', { ascending: false })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
    searchParams.get('date_from'),
    searchParams.get('date_to'),
  );

  const { data, error } = await query;

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(data);
}

/**
 * 保存済みのペアをまとめて団体戦を作る（対戦履歴の編集画面から使う）．
 * ボディ: { date: string, matchNo: number, team1Name: string, team2Name: string, matchIds: string[] }
 * 対戦決定画面での保存は POST /api/matches の teams でペアと同時に作る
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { date, matchNo, matchIds } = body;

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

  const team1Name = normalizeTeamName(body.team1Name);
  const team2Name = normalizeTeamName(body.team2Name);
  if (!team1Name || !team2Name) {
    return NextResponse.json({ error: TEAM_MATCH_MESSAGES.invalidTeamName }, { status: 400 });
  }

  const check = await checkTeamPairs(supabase, session.orgId, matchIds, { expected: { date, matchNo } });
  if (!check.ok) {
    if ('error' in check) return serverError(check.error);
    return NextResponse.json({ error: check.message }, { status: 400 });
  }

  const { data: team, error: insertError } = await supabase
    .from('team_matches')
    .insert({
      org_id: session.orgId,
      date,
      team1_name: team1Name,
      team2_name: team2Name,
      updated_by: session.userId,
    })
    .select('id, date, team1_name, team2_name, created_at')
    .single();

  if (insertError) {
    return serverError(insertError);
  }

  const { error: updateError } = await supabase
    .from('matches')
    .update({ team_match_id: team.id, updated_by: session.userId })
    .eq('org_id', session.orgId)
    .in('id', check.matchIds);

  if (updateError) {
    // ペアの無い団体戦を残さない（DB 関数を使わないためトランザクションにはできず，失敗時に取り消す）
    await supabase.from('team_matches').delete().eq('id', team.id).eq('org_id', session.orgId);
    return serverError(updateError);
  }

  return NextResponse.json(team, { status: 201 });
}
