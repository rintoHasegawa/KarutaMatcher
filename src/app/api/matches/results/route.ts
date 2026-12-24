import { NextRequest, NextResponse } from 'next/server';

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { MAX_MATCHES_PER_SAVE, matchSaveRpcErrorResponse } from '@/lib/api/match-save';
import {
  INVALID_CARD_DIFF_MESSAGE,
  INVALID_PLAYER_MESSAGE,
  isValidCardDiff,
} from '@/lib/api/match-validation';
import { INVALID_BODY_MESSAGE, isRecord, readJsonObject } from '@/lib/api/request-body';
import { authenticate } from '@/lib/auth/authenticate';
import { WRITE_ROLES } from '@/lib/auth/session';
import type { Json } from '@/types/database';
import { isUuid } from '@/utils/uuid';

/** ボディの欄の名前 → DB の列名 */
const FIELD_COLUMNS = { winnerId: 'winner_id', cardDiff: 'card_diff', note: 'note' } as const;
type Field = keyof typeof FIELD_COLUMNS;
const FIELDS = Object.keys(FIELD_COLUMNS) as Field[];

type ResultChange = {
  id: string;
  player1_id: string;
  player2_id: string;
  set: Record<string, Json>;
  expected: Record<string, Json>;
};

/** save_match_results の衝突（field は DB の列名か 'match'・'players'） */
type RpcConflict = { id: string; field: string; current?: Json };

/** 変える前の値の形（今の値と比べるだけなので，範囲は問わない） */
function isExpectedValue(field: Field, value: unknown): value is string | number | null {
  if (field === 'note') return typeof value === 'string';
  if (value === null) return true;
  return field === 'cardDiff' ? Number.isInteger(value) : typeof value === 'string';
}

/** 1 件の変更を検証し，DB 関数に渡す形にする（不正ならエラーメッセージ） */
function parseChange(raw: unknown): ResultChange | string {
  if (!isRecord(raw) || !isRecord(raw.set) || !isRecord(raw.expected)) return INVALID_BODY_MESSAGE;
  const { id, player1Id, player2Id, set, expected } = raw;
  if (!isUuid(id)) return INVALID_BODY_MESSAGE;
  if (!isUuid(player1Id) || !isUuid(player2Id)) return INVALID_PLAYER_MESSAGE;

  const change: ResultChange = {
    id,
    player1_id: player1Id,
    player2_id: player2Id,
    set: {},
    expected: {},
  };
  for (const field of FIELDS) {
    const value = set[field];
    if (value === undefined) continue;
    // 勝者はその対戦の選手のどちらかに限る（統計は勝者を対戦者の一方として数えるため）．
    // player1Id・player2Id が今の対戦の選手と一致することは DB 関数が確かめる
    if (field === 'winnerId' && value !== null && value !== player1Id && value !== player2Id) {
      return INVALID_PLAYER_MESSAGE;
    }
    if (field === 'cardDiff' && !isValidCardDiff(value)) return INVALID_CARD_DIFF_MESSAGE;
    if (field === 'note' && typeof value !== 'string') return INVALID_BODY_MESSAGE;
    const before = expected[field];
    if (!isExpectedValue(field, before)) return INVALID_BODY_MESSAGE;
    change.set[FIELD_COLUMNS[field]] = value as Json;
    change.expected[FIELD_COLUMNS[field]] = before;
  }
  return Object.keys(change.set).length > 0 ? change : INVALID_BODY_MESSAGE;
}

/**
 * 対戦の結果（勝者・枚数差・備考）のうち，変えた欄だけをまとめて保存する．
 * ボディ: { changes: { id, player1Id, player2Id, set: { winnerId?, cardDiff?, note? }, expected: { 同じ欄の，変える前の値 } }[] }
 * ほかの人が先に別の値で保存していた欄・削除された対戦・組み合わせが変わった対戦が 1 つでもあれば，何も保存せずに
 * 409 { error, conflicts: { id, field: 'match' | 'players' | 'winnerId' | 'cardDiff' | 'note', current? }[] } を返す．
 * 比較と保存は DB 関数 save_match_results の 1 トランザクションで行う（間にほかの保存が挟まらない）
 */
export async function PUT(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { changes: rawChanges } = body;
  if (
    !Array.isArray(rawChanges) ||
    rawChanges.length === 0 ||
    rawChanges.length > MAX_MATCHES_PER_SAVE
  ) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const changes: ResultChange[] = [];
  for (const raw of rawChanges) {
    const change = parseChange(raw);
    if (typeof change === 'string') {
      return NextResponse.json({ error: change }, { status: 400 });
    }
    changes.push(change);
  }
  // 同じ対戦が 2 回あると，どちらが保存されるか決まらない
  if (new Set(changes.map((change) => change.id.toLowerCase())).size !== changes.length) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('save_match_results', {
    p_org_id: session.orgId,
    p_changes: changes,
  });
  if (error) return matchSaveRpcErrorResponse(error);

  const result = data as { ok: true } | { ok: false; conflicts: RpcConflict[] };
  if (!result.ok) {
    const conflicts = result.conflicts.map(({ id, field, current }) => ({
      id,
      field: FIELDS.find((name) => FIELD_COLUMNS[name] === field) ?? field,
      ...(current === undefined ? {} : { current }),
    }));
    return NextResponse.json(
      { error: EDIT_CONFLICT_MESSAGES.changedByOthers, conflicts },
      { status: 409 },
    );
  }
  return NextResponse.json({ success: true });
}
