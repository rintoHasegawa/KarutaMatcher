import { NextRequest, NextResponse } from 'next/server';

import { authenticate, type AuthResult } from '@/lib/auth/authenticate';
import { MAX_MATCHES_PER_SAVE } from '@/lib/api/match-save';
import {
  INVALID_CARD_DIFF_MESSAGE,
  isValidCardDiff,
  parseMatchSlot,
} from '@/lib/api/match-validation';
import { INVALID_DATE_MESSAGE, isDateFilter } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { fetchOrgMatches } from '@/lib/supabase/match';
import { fetchOrgPlayerRefs } from '@/lib/supabase/player';
import { WRITE_ROLES } from '@/lib/auth/session';
import { MATCH_REST_CONFLICT_TARGET } from '@/constants/match';
import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { RANKS } from '@/constants/rank';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import { normalizeTeamName } from '@/utils/team-match';
import { isUuid } from '@/utils/uuid';

type PairInput = {
  player1Id: string;
  player2Id: string;
  player1Rank?: string;
  player2Rank?: string;
  note?: string;
  /** 勝者（未指定・null は未記録）。player1Id か player2Id のどちらか */
  winnerId?: string | null;
  /** 枚数差（未指定・null は未記録）。0〜MAX_CARD_DIFF の整数 */
  cardDiff?: number | null;
  /** 団体戦に入れるペアは，ボディの teams の添字（入れないペアは省略） */
  teamIndex?: number;
};

type TeamInput = { team1Name: string; team2Name: string };

const INVALID_BODY_MESSAGE = 'リクエストの形式が不正です';
const INVALID_PLAYER_MESSAGE = '選手の指定が不正です';
const INVALID_RANK_MESSAGE = '級が不正です';

/**
 * 団体戦の指定（teams と各ペアの teamIndex）を検証し，チーム名を整えた一覧を返す（不正ならエラーメッセージ）。
 * 中身の無い団体戦を作らないよう，どの団体戦にも 1 組以上のペアが入っていることを求める
 */
function parseTeams(teams: unknown, pairs: PairInput[]): TeamInput[] | string {
  if (teams === undefined || teams === null) {
    return pairs.every((pair) => pair.teamIndex === undefined || pair.teamIndex === null)
      ? []
      : TEAM_MATCH_MESSAGES.invalidPairs;
  }
  if (!Array.isArray(teams)) return TEAM_MATCH_MESSAGES.invalidPairs;
  const parsed: TeamInput[] = [];
  for (const team of teams) {
    const team1Name = normalizeTeamName((team as Record<string, unknown> | null)?.team1Name);
    const team2Name = normalizeTeamName((team as Record<string, unknown> | null)?.team2Name);
    if (!team1Name || !team2Name) return TEAM_MATCH_MESSAGES.invalidTeamName;
    parsed.push({ team1Name, team2Name });
  }
  const used = new Set<number>();
  for (const pair of pairs) {
    const index = pair.teamIndex;
    if (index === undefined || index === null) continue;
    if (!Number.isInteger(index) || index < 0 || index >= parsed.length) return TEAM_MATCH_MESSAGES.invalidPairs;
    used.add(index);
  }
  return used.size === parsed.length ? parsed : TEAM_MATCH_MESSAGES.noPairs;
}

/** ペアの選手 ID が UUID の形の文字列で指定されているか */
function hasPlayerIds(pair: unknown): pair is PairInput {
  if (!pair || typeof pair !== 'object') return false;
  const { player1Id, player2Id } = pair as Record<string, unknown>;
  return isUuid(player1Id) && isUuid(player2Id);
}

/** 勝者は未記録（未指定・null）か，そのペアの選手のどちらか（統計は勝者を対戦者の一方として数えるため） */
function hasValidWinner(pair: PairInput): boolean {
  const { winnerId } = pair;
  return winnerId === undefined || winnerId === null || winnerId === pair.player1Id || winnerId === pair.player2Id;
}

/** 同じ選手が 2 か所以上（ペアの左右・別のペア・休み）に入っているか（UUID は大文字・小文字を区別しない） */
function hasDuplicatePlayer(playerIds: string[]): boolean {
  return new Set(playerIds.map((id) => id.toLowerCase())).size !== playerIds.length;
}

/** 対戦時の級は未指定（未指定・null はサーバーで選手の今の級を補う）か RANKS のいずれか */
function isOptionalRank(rank: unknown): boolean {
  return rank === undefined || rank === null || (RANKS as readonly unknown[]).includes(rank);
}

/** 備考は未指定（未指定・null は空にする）か文字列 */
function isOptionalNote(note: unknown): boolean {
  return note === undefined || note === null || typeof note === 'string';
}

/** 未指定（undefined・null）か真偽値か（'false' のような文字列は真と扱われてしまうため受け付けない） */
function isOptionalBoolean(value: unknown): boolean {
  return value === undefined || value === null || typeof value === 'boolean';
}

/**
 * 指定された試合番号以降の既存レコードを +1 ずらす（途中挿入対応）
 * 指定 matchNo の試合が存在する場合のみずらし、matches と match_rests を連動させる。
 * 対戦の無い試合番号に残った休みは、別の試合の休みになるか、ずらす途中で UNIQUE 制約に衝突するため、先に消す。
 * DB のエラーが起きたらその時点で止めて返す（呼び出し側は対戦を作成しない。無視して作成すると、
 * 新しいペアが既存の試合と同じ番号に混ざるため）
 */
async function shiftMatchNumbers(
  supabase: AuthResult['supabase'],
  orgId: string,
  date: string,
  matchNo: number,
): Promise<{ message: string } | null> {
  // 対戦より先に取得する（後に取得すると、間に保存された試合の休みを「対戦が無い」と誤って消すため）
  const { data: rests, error: restsError } = await supabase
    .from('match_rests')
    .select('id, match_no')
    .eq('org_id', orgId)
    .eq('date', date)
    .gte('match_no', matchNo);

  if (restsError) return restsError;

  const { data: existing, error: existingError } = await supabase
    .from('matches')
    .select('match_no')
    .eq('org_id', orgId)
    .eq('date', date)
    .eq('match_no', matchNo)
    .limit(1);

  if (existingError) return existingError;
  if (!existing || existing.length === 0) {
    // ずらす試合が無くても、この番号に残った休みがあると新しい試合の休みになってしまう
    const leftoverIds = (rests ?? []).filter((r) => r.match_no === matchNo).map((r) => r.id);
    if (leftoverIds.length === 0) return null;
    // 読んだ後に別の番号へ動いた休みは消さないよう、番号も条件にする
    const { error } = await supabase
      .from('match_rests')
      .delete()
      .in('id', leftoverIds)
      .eq('match_no', matchNo);
    return error;
  }

  const { data: toShift, error: toShiftError } = await supabase
    .from('matches')
    .select('id, match_no')
    .eq('org_id', orgId)
    .eq('date', date)
    .gte('match_no', matchNo)
    .order('match_no', { ascending: false });

  if (toShiftError) return toShiftError;
  if (!toShift) return null;

  // 大きい番号から順に +1 する（ユニーク制約違反を防ぐ）
  const affectedNos = [...new Set(toShift.map((r) => r.match_no))].sort((a, b) => b - a);

  const orphans = (rests ?? []).filter((r) => !affectedNos.includes(r.match_no));
  if (orphans.length > 0) {
    // 読んだ後に別の番号へ動いた休みは消さないよう、番号も条件にする
    const { error } = await supabase
      .from('match_rests')
      .delete()
      .in('id', orphans.map((r) => r.id))
      .in('match_no', orphans.map((r) => r.match_no));
    if (error) return error;
  }

  for (const row of toShift) {
    const { error } = await supabase
      .from('matches')
      .update({ match_no: row.match_no + 1 })
      .eq('id', row.id);
    if (error) return error;
  }

  // match_rests も連動して +1 ずらす
  for (const oldNo of affectedNos) {
    const { error } = await supabase
      .from('match_rests')
      .update({ match_no: oldNo + 1 })
      .eq('org_id', orgId)
      .eq('date', date)
      .eq('match_no', oldNo);
    if (error) return error;
  }

  return null;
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
  if (!isDateFilter(dateFrom) || !isDateFilter(dateTo)) {
    return NextResponse.json({ error: INVALID_DATE_MESSAGE }, { status: 400 });
  }

  const { matches, error } = await fetchOrgMatches(supabase, session.orgId, { dateFrom, dateTo });

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(matches);
}

/**
 * 対戦データを一括保存する
 * ボディ: { date: string, matchNo: number,
 *          pairs: { player1Id, player2Id, player1Rank?, player2Rank?, note, winnerId?, cardDiff?, teamIndex? }[],
 *          teams?: { team1Name, team2Name }[] }
 * teams を渡すと団体戦を作り，teamIndex を持つペアをその団体戦に入れる（対戦決定画面の保存）。
 * winnerId・cardDiff を渡すと結果も同じ insert で保存する（対戦履歴の手入力追加。
 * 作成と結果更新を分けると，作成済みで結果の無い対戦や，再送による重複作成が起こりうるため）
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  const { pairs, shiftExisting, restPlayerId, teams } = input;

  const slot = parseMatchSlot(input);
  if (typeof slot === 'string') {
    return NextResponse.json({ error: slot }, { status: 400 });
  }
  const { date, matchNo } = slot;

  if (!Array.isArray(pairs) || pairs.length === 0) {
    return NextResponse.json({ error: 'ペアデータは必須です' }, { status: 400 });
  }

  if (pairs.length > MAX_MATCHES_PER_SAVE || !isOptionalBoolean(shiftExisting)) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  if (!pairs.every(hasPlayerIds)) {
    return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
  }

  // 結果（勝者・枚数差）と級は，繰り下げ・作成より前に検証する
  // （書き込みの後で拒否すると，試合番号だけずれた・結果の無い対戦が残るため）
  if (!pairs.every(hasValidWinner)) {
    return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
  }

  if (!pairs.every((pair) => pair.cardDiff === undefined || isValidCardDiff(pair.cardDiff))) {
    return NextResponse.json({ error: INVALID_CARD_DIFF_MESSAGE }, { status: 400 });
  }

  if (!pairs.every((pair) => isOptionalRank(pair.player1Rank) && isOptionalRank(pair.player2Rank))) {
    return NextResponse.json({ error: INVALID_RANK_MESSAGE }, { status: 400 });
  }

  if (!pairs.every((pair) => isOptionalNote(pair.note))) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const teamInputs = parseTeams(teams, pairs);
  if (typeof teamInputs === 'string') {
    return NextResponse.json({ error: teamInputs }, { status: 400 });
  }

  // 休み選手は任意。指定されていれば UUID の形に限る（DB に渡すと 500 になるため）
  // 未指定（undefined・null・空文字）は休みなし．それ以外は UUID の形でなければ不正
  const hasRest = restPlayerId !== undefined && restPlayerId !== null && restPlayerId !== '';
  if (hasRest && !isUuid(restPlayerId)) {
    return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
  }

  const restId = hasRest ? (restPlayerId as string) : null;

  const referencedIds = pairs.flatMap((pair) => [pair.player1Id, pair.player2Id]);
  if (restId) referencedIds.push(restId);

  // 同じ選手が 2 か所以上に入ったまま保存すると，統計や参加人数が壊れる
  if (hasDuplicatePlayer(referencedIds)) {
    return NextResponse.json({ error: EDIT_CONFLICT_MESSAGES.duplicatePlayers }, { status: 400 });
  }

  // 参照する選手（ペア・休み）が全てこの会の削除されていない選手かを、書き込み
  // （繰り下げ・一括作成）より前に確かめる。RLS は所属するどの会の選手も通すため、
  // 別の会の選手 ID を送ると別の会の選手を参照する対戦が作られてしまう。
  // 同じ問い合わせで、ペイロードに無い級の補完も兼ねる
  const { players, error: playersError } = await fetchOrgPlayerRefs(
    supabase,
    session.orgId,
    referencedIds,
  );

  if (playersError) {
    return serverError(playersError);
  }

  if (!referencedIds.every((id) => players.get(id)?.deleted === false)) {
    return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
  }

  // 明示的に要求された場合のみ、途中挿入のため既存レコードの試合番号をずらす
  if (shiftExisting) {
    const shiftError = await shiftMatchNumbers(supabase, session.orgId, date, matchNo);
    if (shiftError) {
      return serverError(shiftError);
    }
  }

  // 団体戦は対戦より先に作る（対戦の team_match_id が団体戦を参照するため）。
  // ID をここで決めておき，ペアの teamIndex から引けるようにする
  const teamRows = teamInputs.map((team) => ({
    id: crypto.randomUUID(),
    org_id: session.orgId,
    date,
    team1_name: team.team1Name,
    team2_name: team.team2Name,
    updated_by: session.userId,
  }));

  if (teamRows.length > 0) {
    const { error: teamError } = await supabase.from('team_matches').insert(teamRows);
    if (teamError) {
      return serverError(teamError);
    }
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
    winner_id: pair.winnerId ?? null,
    card_diff: pair.cardDiff ?? null,
    team_match_id:
      pair.teamIndex === undefined || pair.teamIndex === null ? null : teamRows[pair.teamIndex].id,
    updated_by: session.userId,
  }));

  const { data, error } = await supabase.from('matches').insert(inserts).select('*');

  if (error) {
    // ペアの無い団体戦を残さない（対戦の作成と同じトランザクションにはできないため，失敗時に取り消す）
    if (teamRows.length > 0) {
      await supabase
        .from('team_matches')
        .delete()
        .eq('org_id', session.orgId)
        .in('id', teamRows.map((team) => team.id));
    }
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
