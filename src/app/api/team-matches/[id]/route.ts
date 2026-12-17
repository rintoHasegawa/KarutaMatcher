import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { WRITE_ROLES } from '@/lib/auth/session';
import { checkTeamPairs } from '@/lib/supabase/team-match';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import type { TablesUpdate } from '@/types/database';
import { normalizeTeamName } from '@/utils/team-match';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string }> };

function notFound() {
  return NextResponse.json({ error: TEAM_MATCH_MESSAGES.notFound }, { status: 404 });
}

/**
 * 団体戦のチーム名・含めるペアを変更する．
 * ボディ: { team1Name?: string, team2Name?: string, matchIds?: string[] }
 * matchIds を渡すと，団体戦に含めるペアをその一覧に置き換える（外したペアは個人戦に戻る）．
 * ペアを全部外すときは DELETE を使う
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  if (!isUuid(id)) return notFound();

  const body = await request.json();
  const { team1Name: rawTeam1, team2Name: rawTeam2, matchIds } = body ?? {};

  const updateData: TablesUpdate<'team_matches'> = { updated_by: session.userId };
  if (rawTeam1 !== undefined) {
    const name = normalizeTeamName(rawTeam1);
    if (!name) return NextResponse.json({ error: TEAM_MATCH_MESSAGES.invalidTeamName }, { status: 400 });
    updateData.team1_name = name;
  }
  if (rawTeam2 !== undefined) {
    const name = normalizeTeamName(rawTeam2);
    if (!name) return NextResponse.json({ error: TEAM_MATCH_MESSAGES.invalidTeamName }, { status: 400 });
    updateData.team2_name = name;
  }

  if (Object.keys(updateData).length <= 1 && matchIds === undefined) {
    return NextResponse.json({ error: '更新するフィールドがありません' }, { status: 400 });
  }

  const { data: team, error: fetchError } = await supabase
    .from('team_matches')
    .select('id, date')
    .eq('id', id)
    .eq('org_id', session.orgId)
    .maybeSingle();

  if (fetchError) return serverError(fetchError);
  if (!team) return notFound();

  let newMatchIds: string[] | null = null;
  if (matchIds !== undefined) {
    // 今のペアの試合番号に揃える（ペアが 1 組も無い団体戦なら，指定したペアどうしが揃っていればよい）
    const { data: current, error: currentError } = await supabase
      .from('matches')
      .select('match_no')
      .eq('org_id', session.orgId)
      .eq('team_match_id', id)
      .limit(1);
    if (currentError) return serverError(currentError);

    const check = await checkTeamPairs(supabase, session.orgId, matchIds, {
      expected: { date: team.date, matchNo: current?.[0]?.match_no },
      allowTeamMatchId: id,
    });
    if (!check.ok) {
      if ('error' in check) return serverError(check.error);
      return NextResponse.json({ error: check.message }, { status: 400 });
    }
    newMatchIds = check.matchIds;
  }

  const { data: updated, error: updateError } = await supabase
    .from('team_matches')
    .update(updateData)
    .eq('id', id)
    .eq('org_id', session.orgId)
    .select('id, date, team1_name, team2_name, created_at')
    .maybeSingle();

  if (updateError) return serverError(updateError);
  if (!updated) return notFound();

  if (newMatchIds) {
    // 先に加えてから外す（途中で失敗しても団体戦が空にならないように）
    const { error: addError } = await supabase
      .from('matches')
      .update({ team_match_id: id, updated_by: session.userId })
      .eq('org_id', session.orgId)
      .in('id', newMatchIds)
      .is('team_match_id', null);
    if (addError) return serverError(addError);

    const { error: removeError } = await supabase
      .from('matches')
      .update({ team_match_id: null, updated_by: session.userId })
      .eq('org_id', session.orgId)
      .eq('team_match_id', id)
      .not('id', 'in', `(${newMatchIds.join(',')})`);
    if (removeError) return serverError(removeError);
  }

  return NextResponse.json(updated);
}

/** 団体戦を解除する（含めていたペアは個人戦として残る．DB の外部キーで team_match_id が NULL になる） */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  if (!isUuid(id)) return notFound();

  const { data, error } = await supabase
    .from('team_matches')
    .delete()
    .eq('id', id)
    .eq('org_id', session.orgId)
    .select('id');

  if (error) return serverError(error);
  if (!data || data.length === 0) return notFound();

  return NextResponse.json({ success: true });
}
