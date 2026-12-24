import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { teamMatchRpcErrorResponse } from '@/lib/api/team-match';
import { WRITE_ROLES } from '@/lib/auth/session';
import { checkTeamPairs } from '@/lib/supabase/team-match';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { normalizeTeamName } from '@/utils/team-match';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string }> };

function notFound() {
  return NextResponse.json({ error: TEAM_MATCH_MESSAGES.notFound }, { status: 404 });
}

/** 画面で見ていた団体戦の内容 */
type ExpectedTeam = { team1Name: string; team2Name: string; matchIds: string[] };

/** 画面で見ていた団体戦の内容を検証する（不正なら null） */
function parseExpected(value: unknown): ExpectedTeam | null {
  if (typeof value !== 'object' || value === null) return null;
  const { team1Name, team2Name, matchIds } = value as Record<string, unknown>;
  if (typeof team1Name !== 'string' || typeof team2Name !== 'string') return null;
  if (!Array.isArray(matchIds) || !matchIds.every(isUuid)) return null;
  return { team1Name, team2Name, matchIds };
}

/** 画面で見ていた内容と，今の団体戦の内容が違うか */
function isTeamChanged(
  expected: ExpectedTeam,
  team: { team1_name: string; team2_name: string },
  matchIds: string[],
): boolean {
  const seen = new Set(expected.matchIds);
  return (
    expected.team1Name !== team.team1_name ||
    expected.team2Name !== team.team2_name ||
    seen.size !== matchIds.length ||
    matchIds.some((matchId) => !seen.has(matchId))
  );
}

/**
 * 団体戦のチーム名・含めるペアを変更する．
 * ボディ: { team1Name?: string, team2Name?: string, matchIds?: string[], expected?: { team1Name, team2Name, matchIds } }
 * expected（画面で見ていた内容）を渡すと，今の内容と違うとき（ほかの人が先に変えていた）は何も変えずに 409 を返す．
 * matchIds を渡すと，団体戦に含めるペアをその一覧に置き換える（外したペアは個人戦に戻る）．
 * ペアを全部外すときは DELETE を使う．
 * 書き込みは DB 関数 update_team_match の 1 回だけで行い，途中で失敗しても一部だけ変わった状態を残さない（Issue #227）
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  if (!isUuid(id)) return notFound();

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { team1Name: rawTeam1, team2Name: rawTeam2, matchIds, expected: rawExpected } = body;

  let team1Name: string | null = null;
  let team2Name: string | null = null;
  if (rawTeam1 !== undefined) {
    team1Name = normalizeTeamName(rawTeam1);
    if (!team1Name) return NextResponse.json({ error: TEAM_MATCH_MESSAGES.invalidTeamName }, { status: 400 });
  }
  if (rawTeam2 !== undefined) {
    team2Name = normalizeTeamName(rawTeam2);
    if (!team2Name) return NextResponse.json({ error: TEAM_MATCH_MESSAGES.invalidTeamName }, { status: 400 });
  }

  if (team1Name === null && team2Name === null && matchIds === undefined) {
    return NextResponse.json({ error: '更新するフィールドがありません' }, { status: 400 });
  }

  const expected = rawExpected === undefined ? null : parseExpected(rawExpected);
  if (rawExpected !== undefined && !expected) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const { data: team, error: fetchError } = await supabase
    .from('team_matches')
    .select('id, date, team1_name, team2_name')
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
      // ほかの人が先にペアを削除した等で指定が合わなくなったときは，入力の誤りではなく衝突として知らせる
      if (expected) {
        const { data: pairs, error: pairsError } = await supabase
          .from('matches')
          .select('id')
          .eq('org_id', session.orgId)
          .eq('team_match_id', id);
        if (pairsError) return serverError(pairsError);
        if (isTeamChanged(expected, team, pairs.map((pair) => pair.id))) {
          return NextResponse.json({ error: TEAM_MATCH_MESSAGES.changedByOthers }, { status: 409 });
        }
      }
      return NextResponse.json({ error: check.message }, { status: 400 });
    }
    newMatchIds = check.matchIds;
  }

  // チーム名の更新とペアの付け替えを 1 トランザクションで行う（RLS は利用者の権限で効く）
  const changes = {
    p_org_id: session.orgId,
    p_team_match_id: id,
    p_team1_name: team1Name,
    p_team2_name: team2Name,
    p_match_ids: newMatchIds,
  };
  const { data: updated, error: updateError } = expected
    ? await supabase.rpc('update_team_match_if_unchanged', {
        ...changes,
        p_expected_team1_name: expected.team1Name,
        p_expected_team2_name: expected.team2Name,
        p_expected_match_ids: expected.matchIds,
      })
    : await supabase.rpc('update_team_match', changes);

  if (updateError) return teamMatchRpcErrorResponse(updateError);
  if (!updated) return notFound();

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
