import { NextRequest, NextResponse } from 'next/server';

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { MAX_MATCHES_PER_SAVE, matchSaveRpcErrorResponse } from '@/lib/api/match-save';
import { INVALID_PLAYER_MESSAGE, parseMatchSlot } from '@/lib/api/match-validation';
import { INVALID_BODY_MESSAGE, isRecord, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { authenticate } from '@/lib/auth/authenticate';
import { WRITE_ROLES } from '@/lib/auth/session';
import { fetchOrgPlayerRefs } from '@/lib/supabase/player';
import { isUuid } from '@/utils/uuid';

type PlayerPair = { player1Id: string; player2Id: string };
type Expected = { pairs: Record<string, [string, string]>; restPlayerId: string | null };

function isOptionalPlayerId(value: unknown): value is string | null {
  return value === null || isUuid(value);
}

function isPlayerPair(value: unknown): value is PlayerPair {
  return isRecord(value) && isUuid(value.player1Id) && isUuid(value.player2Id);
}

function isShortList(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length <= MAX_MATCHES_PER_SAVE;
}

/** 編集を始めたときの組み合わせ・休みを検証する（不正なら null） */
function parseExpected(value: unknown): Expected | null {
  if (!isRecord(value) || !isRecord(value.pairs) || !isOptionalPlayerId(value.restPlayerId))
    return null;
  const entries = Object.entries(value.pairs);
  const isValid =
    entries.length <= MAX_MATCHES_PER_SAVE &&
    entries.every(
      ([id, pair]) => isUuid(id) && Array.isArray(pair) && pair.length === 2 && pair.every(isUuid),
    );
  if (!isValid) return null;
  return { pairs: value.pairs as Expected['pairs'], restPlayerId: value.restPlayerId };
}

/**
 * 1 試合の組み合わせ（ペアの削除・選手の変更・ペアの追加・休み）をまとめて保存する．
 * ボディ: { date, matchNo, expected: { pairs: { <対戦 ID>: [player1Id, player2Id] }, restPlayerId },
 *          deletes: string[], updates: { id, player1Id, player2Id }[], inserts: { player1Id, player2Id }[],
 *          restPlayerId: string | null }
 * expected は編集を始めたときの全体．今の組み合わせ・休みと少しでも違えば（ほかの人が先に保存していた），
 * 何も保存せずに 409 { error, current: { pairs, restPlayerId } } を返す．
 * 選手が変わったペアの結果は消す（左右の入れ替えだけなら残す）．ペアが無くなれば休みも消す．
 * 比較と保存は DB 関数 save_match_pairings の 1 トランザクションで行う
 */
export async function PUT(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const slot = parseMatchSlot(body);
  if (typeof slot === 'string') {
    return NextResponse.json({ error: slot }, { status: 400 });
  }

  const expected = parseExpected(body.expected);
  const { deletes, updates, inserts, restPlayerId } = body;
  if (!expected || !isShortList(deletes) || !isShortList(updates) || !isShortList(inserts)) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  if (
    !updates.every(isPlayerPair) ||
    !inserts.every(isPlayerPair) ||
    !isOptionalPlayerId(restPlayerId)
  ) {
    return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
  }
  // 同じ対戦を 2 回指定すると，どちらになるか決まらない．この試合の対戦でない ID は DB 関数が対象にしない
  const targetIds = [
    ...deletes,
    ...updates.map((update) => (update as PlayerPair & { id?: unknown }).id),
  ];
  // UUID は大文字・小文字が違っても同じ対戦を指すので，揃えて比べる
  if (
    !targetIds.every(isUuid) ||
    new Set(targetIds.map((id) => id.toLowerCase())).size !== targetIds.length
  ) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  // 参照する選手がこの会の選手かを確かめる（RLS は所属するどの会の選手も通すため）．既存のペアの変更では，
  // 後から削除された選手の入れ替えがあるため削除済みも許し，新しく入れる（追加するペア・休み）ときは許さない
  const newPlayerIds = inserts.flatMap((pair) => [pair.player1Id, pair.player2Id]);
  if (restPlayerId !== null && restPlayerId !== expected.restPlayerId)
    newPlayerIds.push(restPlayerId);
  const referencedIds = [
    ...updates.flatMap((pair) => [pair.player1Id, pair.player2Id]),
    ...newPlayerIds,
  ];
  const { players, error: playersError } = await fetchOrgPlayerRefs(
    supabase,
    session.orgId,
    referencedIds,
  );
  if (playersError) return serverError(playersError);
  if (
    !referencedIds.every((id) => players.has(id)) ||
    !newPlayerIds.every((id) => players.get(id)?.deleted === false)
  ) {
    return NextResponse.json({ error: INVALID_PLAYER_MESSAGE }, { status: 400 });
  }

  // 対戦時の級は，選手の今の級にする
  const toRow = ({ player1Id, player2Id }: PlayerPair) => ({
    player1_id: player1Id,
    player2_id: player2Id,
    player1_rank: players.get(player1Id)!.rank,
    player2_rank: players.get(player2Id)!.rank,
  });
  const { data, error } = await supabase.rpc('save_match_pairings', {
    p_org_id: session.orgId,
    p_date: slot.date,
    p_match_no: slot.matchNo,
    p_expected: { pairs: expected.pairs, rest: expected.restPlayerId },
    p_changes: {
      deletes: deletes as string[],
      updates: updates.map((update) => ({
        id: (update as PlayerPair & { id: string }).id,
        ...toRow(update),
      })),
      inserts: inserts.map(toRow),
      rest: restPlayerId,
    },
  });
  if (error) return matchSaveRpcErrorResponse(error);

  const result = data as
    { ok: true; remaining: number } | { ok: false; pairs: Expected['pairs']; rest: string | null };
  if (!result.ok) {
    return NextResponse.json(
      {
        error: EDIT_CONFLICT_MESSAGES.changedByOthers,
        current: { pairs: result.pairs, restPlayerId: result.rest },
      },
      { status: 409 },
    );
  }
  return NextResponse.json({ success: true });
}
