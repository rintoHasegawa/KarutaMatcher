import { NextRequest, NextResponse } from 'next/server';

import { PLAYER_MESSAGES } from '@/constants/messages';
import { PLAYER_BULK_MAX } from '@/constants/player';
import { INVALID_GRADE_OPTION_MESSAGE } from '@/lib/api/player-grade-option';
import {
  INVALID_ACTIVE_MESSAGE,
  INVALID_RANK_MESSAGE,
  isRank,
  parseGuestOrgName,
  parsePlayerName,
  parsePlayerNameKana,
} from '@/lib/api/player-validation';
import { INVALID_BODY_MESSAGE, isRecord, readJsonObject } from '@/lib/api/request-body';
import { errorResponse, serverError } from '@/lib/api/response';
import { authenticate } from '@/lib/auth/authenticate';
import { WRITE_ROLES } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { rematchAttendanceResponses } from '@/lib/supabase/attendance';
import { fetchOrgGradeOptionIds } from '@/lib/supabase/organization';
import type { TablesInsert } from '@/types/database';
import { isUuid } from '@/utils/uuid';

const TOO_MANY_MESSAGE = `一度に指定できる選手は${PLAYER_BULK_MAX}人までです`;

type ParsedPlayer = Pick<
  TablesInsert<'players'>,
  'name' | 'name_kana' | 'rank' | 'grade_option_id' | 'is_guest' | 'guest_org_name'
>;

/** 登録する 1 人分の入力を検証する（規則は POST /api/players と同じ．所属かるた会名があればゲストとする） */
function parseBulkPlayer(
  value: unknown,
  gradeOptionIds: ReadonlySet<string>,
): { value: ParsedPlayer } | { error: string } {
  if (!isRecord(value)) return { error: INVALID_BODY_MESSAGE };

  const name = parsePlayerName(value.name);
  if ('error' in name) return name;
  const nameKana = parsePlayerNameKana(value.nameKana);
  if ('error' in nameKana) return nameKana;
  if (!isRank(value.rank)) return { error: INVALID_RANK_MESSAGE };
  const guestOrgName = parseGuestOrgName(value.guestOrgName);
  if ('error' in guestOrgName) return guestOrgName;

  // 未設定とみなすのは未指定・null・空だけ（0 や false は誤りとして扱う）．UUID は大文字・小文字を区別しない
  const gradeInput = value.gradeOptionId ?? '';
  if (typeof gradeInput !== 'string') return { error: INVALID_GRADE_OPTION_MESSAGE };
  const gradeOptionId = gradeInput === '' ? null : gradeInput.toLowerCase();
  if (gradeOptionId !== null && !gradeOptionIds.has(gradeOptionId)) return { error: INVALID_GRADE_OPTION_MESSAGE };

  return {
    value: {
      name: name.value,
      name_kana: nameKana.value,
      rank: value.rank,
      grade_option_id: gradeOptionId,
      is_guest: guestOrgName.value !== null,
      guest_org_name: guestOrgName.value,
    },
  };
}

/**
 * 選手をまとめて登録する（全員アクティブ）．
 * ボディは { players: [{ name, nameKana, rank, gradeOptionId?, guestOrgName? }] }．
 * 1 人でも入力に誤りがあればだれも登録しない．登録は 1 回の insert で行い，途中まで登録された状態を作らない
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  const body = await readJsonObject(request);
  if (!body || !Array.isArray(body.players)) return errorResponse(400, INVALID_BODY_MESSAGE);
  if (body.players.length === 0) return errorResponse(400, '登録する選手がいません');
  if (body.players.length > PLAYER_BULK_MAX) return errorResponse(400, TOO_MANY_MESSAGE);

  const { gradeOptionIds, error: gradeError } = await fetchOrgGradeOptionIds(supabase, session.orgId);
  if (gradeError) return serverError(gradeError);

  const rows: TablesInsert<'players'>[] = [];
  for (const [i, player] of body.players.entries()) {
    const parsed = parseBulkPlayer(player, gradeOptionIds);
    if ('error' in parsed) return errorResponse(400, `${i + 1}人目: ${parsed.error}`);
    rows.push({ ...parsed.value, is_active: true, org_id: session.orgId, updated_by: session.userId });
  }

  const { data, error } = await supabase.from('players').insert(rows).select('id, name, name_kana');
  if (error) return serverError(error);

  // 出欠の回答は master 以上しか書き換えられない（RLS）ため，選手を登録できるロールを確かめたうえで service role で書く
  const matchError = await rematchAttendanceResponses(
    createAdminClient(audit),
    session.orgId,
    data.flatMap((p) => [p.name, p.name_kana]),
  );
  // 選手の登録は済んでいるため失敗にはしない（次の「最新を取り込む」で照合し直される）
  if (matchError) console.error('Failed to rematch attendance responses after creating players:', matchError);

  return NextResponse.json({ created: data.length }, { status: 201 });
}

/**
 * 選手のアクティブ・非アクティブをまとめて切り替える．ボディは { ids: string[], isActive: boolean }．
 * 1 人でも見つからなければ（別の会・存在しない・削除済み），だれも変えずに 404 を返す
 */
export async function PATCH(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = await readJsonObject(request);
  if (!body || !Array.isArray(body.ids) || body.ids.length === 0) return errorResponse(400, INVALID_BODY_MESSAGE);
  const { isActive } = body;
  if (typeof isActive !== 'boolean') return errorResponse(400, INVALID_ACTIVE_MESSAGE);
  // UUID の形でない ID は DB に問い合わせると 500 になるため，存在しない選手として 404
  if (!body.ids.every(isUuid)) return errorResponse(404, PLAYER_MESSAGES.bulkNotFound);
  // UUID は大文字・小文字を区別しない．重複を残すと，下の人数の比較が合わなくなる
  const ids = [...new Set(body.ids.map((id: string) => id.toLowerCase()))];
  if (ids.length > PLAYER_BULK_MAX) return errorResponse(400, TOO_MANY_MESSAGE);

  const { data: found, error: findError } = await supabase
    .from('players')
    .select('id')
    .eq('org_id', session.orgId)
    .is('deleted_at', null)
    .in('id', ids);
  if (findError) return serverError(findError);
  if (found.length !== ids.length) return errorResponse(404, PLAYER_MESSAGES.bulkNotFound);

  // 既に同じ状態の選手は除く（変わっていないのに，最終更新者と変更履歴だけが変わるのを防ぐ）
  const { data, error } = await supabase
    .from('players')
    .update({ is_active: isActive, updated_by: session.userId })
    .eq('org_id', session.orgId)
    .is('deleted_at', null)
    .eq('is_active', !isActive)
    .in('id', ids)
    .select('id');
  if (error) return serverError(error);

  return NextResponse.json({ updated: data.length });
}
