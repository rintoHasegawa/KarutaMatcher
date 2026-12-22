import { NextRequest, NextResponse } from 'next/server';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import {
  draftAfterCommit,
  draftPlayerIds,
  normalizeDraft,
  parseDraft,
  unmatchedPlayerIds,
} from '@/features/match-decision/utils/draft-state';
import { matchDraftRpcErrorResponse, parseDraftTarget, type MatchDraftResponse } from '@/lib/api/match-draft';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { authenticate } from '@/lib/auth/authenticate';
import { WRITE_ROLES } from '@/lib/auth/session';
import { fetchOrgPlayerRefs } from '@/lib/supabase/player';

function conflictResponse(): NextResponse {
  return NextResponse.json({ error: MATCH_DRAFT_MESSAGES.changedByOthers }, { status: 409 });
}

/**
 * 下書きを対戦として保存する（その日の次の試合番号で，対戦・団体戦・休みを作り，下書きを次の試合用に空ける）．
 * ボディ: { expectedVersion: number, date: string（画面に表示している日付．この日付で記録する） }
 *
 * 保存する組み合わせはボディでは受け取らず，サーバーの下書きから組み立てる．下書きの version が
 * expectedVersion と違えば（他の人が変更・保存した）409 を返して何も作らない．確認から作成までの間に
 * 変わった場合も DB 関数が行をロックして確かめるため，2 人が同時に押しても対戦は 1 組分だけ作られる
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const target = parseDraftTarget(body);
  if (typeof target === 'string') {
    return NextResponse.json({ error: target }, { status: 400 });
  }
  const { expectedVersion, date } = target;

  const { data: row, error: rowError } = await supabase
    .from('match_drafts')
    .select('version, date, state')
    .eq('org_id', session.orgId)
    .maybeSingle();

  if (rowError) {
    return serverError(rowError);
  }

  // 下書きの日付が前の日なのは，日付をまたいで決めていたとき（画面が続きとして表示した下書き）
  if (!row || row.version !== expectedVersion || row.date > date) {
    return conflictResponse();
  }

  const parsed = parseDraft(row.state);
  if (!parsed.ok) {
    return NextResponse.json({ error: MATCH_DRAFT_MESSAGES.invalidState }, { status: 400 });
  }

  // 選手はこの会の削除されていない選手に限る（RLS は所属するどの会の選手も通すため）
  const { players, error: playersError } = await fetchOrgPlayerRefs(
    supabase,
    session.orgId,
    draftPlayerIds(parsed.draft),
  );
  if (playersError) {
    return serverError(playersError);
  }

  const draft = normalizeDraft(parsed.draft, { has: (id) => players.get(id)?.deleted === false });
  if (draft.pairs.length === 0) {
    return NextResponse.json({ error: MATCH_DRAFT_MESSAGES.noPairs }, { status: 400 });
  }
  // 画面を開いている間に選手が削除されるとペアが外れて相手が余る．画面と違う内容で保存しないよう止める
  if (unmatchedPlayerIds(draft).length > 0) {
    return NextResponse.json({ error: MATCH_DRAFT_MESSAGES.unmatchedPlayers }, { status: 400 });
  }

  // 下書きの団体戦の ID は端末が決めた値のため，そのまま使わずサーバーで付け直す
  const teamIds = new Map(draft.teamGroups.map((group) => [group.id, crypto.randomUUID()]));
  const nextDraft = draftAfterCommit(draft);

  const { data, error } = await supabase.rpc('commit_match_draft', {
    p_org_id: session.orgId,
    p_expected_version: expectedVersion,
    p_date: date,
    p_pairs: draft.pairs.map((pair) => ({
      player1_id: pair.p1,
      player2_id: pair.p2,
      player1_rank: players.get(pair.p1)?.rank ?? null,
      player2_rank: players.get(pair.p2)?.rank ?? null,
      note: pair.note,
      team_match_id: pair.teamGroupId === undefined ? null : (teamIds.get(pair.teamGroupId) ?? null),
    })),
    p_teams: draft.teamGroups.map((group) => ({
      id: teamIds.get(group.id) ?? null,
      team1_name: group.team1Name,
      team2_name: group.team2Name,
    })),
    p_rest_player_id: draft.restPlayerId,
    p_next_state: nextDraft,
  });

  if (error) {
    return matchDraftRpcErrorResponse(error);
  }

  const result = data as { match_no: number; version: number; updated_at: string };
  const next: MatchDraftResponse = {
    version: result.version,
    date,
    state: nextDraft,
    updatedAt: result.updated_at,
  };
  return NextResponse.json({ matchNo: result.match_no, ...next }, { status: 201 });
}
