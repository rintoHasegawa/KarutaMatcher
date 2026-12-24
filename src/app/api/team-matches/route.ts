import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { parseMatchSlot } from '@/lib/api/match-validation';
import { INVALID_BODY_MESSAGE, INVALID_DATE_MESSAGE, isDateFilter, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { teamMatchRpcErrorResponse } from '@/lib/api/team-match';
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

  const dateFrom = searchParams.get('date_from');
  const dateTo = searchParams.get('date_to');
  if (!isDateFilter(dateFrom) || !isDateFilter(dateTo)) {
    return NextResponse.json({ error: INVALID_DATE_MESSAGE }, { status: 400 });
  }

  const query = applyDateRange(
    supabase
      .from('team_matches')
      .select('id, date, team1_name, team2_name, created_at')
      .eq('org_id', session.orgId)
      .order('date', { ascending: false })
      .order('created_at', { ascending: true })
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
 * 保存済みのペアをまとめて団体戦を作る（対戦履歴の編集画面から使う）．
 * ボディ: { date: string, matchNo: number, team1Name: string, team2Name: string, matchIds: string[] }
 * 対戦決定画面での保存は POST /api/matches の teams でペアと同時に作る．
 * 団体戦の作成とペアの付け替えは DB 関数 create_team_match の 1 トランザクションで行い，
 * ペアの付け替えに失敗したときに中身の無い団体戦を残さない（Issue #227）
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
  const { matchIds } = body;

  const slot = parseMatchSlot(body);
  if (typeof slot === 'string') {
    return NextResponse.json({ error: slot }, { status: 400 });
  }
  const { date, matchNo } = slot;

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

  const { data: team, error: createError } = await supabase.rpc('create_team_match', {
    p_org_id: session.orgId,
    p_date: date,
    p_team1_name: team1Name,
    p_team2_name: team2Name,
    p_match_ids: check.matchIds,
  });

  if (createError) {
    return teamMatchRpcErrorResponse(createError);
  }

  return NextResponse.json(team, { status: 201 });
}
