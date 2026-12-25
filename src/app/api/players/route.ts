import { NextRequest, NextResponse } from 'next/server';

import { ATTENDANCE_NAME_MAX_LENGTH } from '@/constants/attendance';
import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { resolvePlayerGradeOption } from '@/lib/api/player-grade-option';
import {
  INVALID_ACTIVE_MESSAGE,
  INVALID_GUEST_MESSAGE,
  INVALID_RANK_MESSAGE,
  isRank,
  parseGuestOrgName,
  parsePlayerName,
  parsePlayerNameKana,
} from '@/lib/api/player-validation';
import { serverError } from '@/lib/api/response';
import { createAdminClient } from '@/lib/supabase/admin';
import { rematchAttendanceResponses } from '@/lib/supabase/attendance';
import { fetchOrgPlayerList } from '@/lib/supabase/player';
import { WRITE_ROLES } from '@/lib/auth/session';


/**
 * 選手一覧を取得する
 * 既定では論理削除済みの選手を除く．`include_deleted=1` のときは削除済みも含める
 * （過去の対戦の選手名を解決する画面用．削除済みかはレスポンスの `deleted_at` で判別する）
 */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { searchParams } = request.nextUrl;

  // 空白だけのキーワードは検索なしとして扱う（fetchOrgPlayerList が前後の空白を除く）
  const { players, error } = await fetchOrgPlayerList(supabase, session.orgId, {
    search: searchParams.get('search') ?? '',
    sortField: searchParams.get('sort_field') ?? 'name',
    sortOrder: searchParams.get('sort_order') ?? 'asc',
    activeFilter: searchParams.get('active') ?? 'active',
    includeDeleted: searchParams.get('include_deleted') === '1',
  });

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(players);
}

/**
 * 選手を新規登録する．
 * 登録の直後に，選手の名前・読みと同じ名前の出欠の回答を照合し直す（次の取り込みを待たずに当てる）．
 * ボディの attendanceName（任意）は，一致する選手がいなかった調整さんの名前（出欠表・対戦決定の「選手として登録」から来たとき）．
 * 指定されていればその名前も照合し直す（登録した名前・読みが調整さんの名前と一致するときだけ当たる）
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const { name, nameKana, rank, gradeOptionId, isGuest, isActive, guestOrgName, attendanceName } = body;

  const parsedName = parsePlayerName(name);
  if ('error' in parsedName) {
    return NextResponse.json({ error: parsedName.error }, { status: 400 });
  }

  const parsedNameKana = parsePlayerNameKana(nameKana);
  if ('error' in parsedNameKana) {
    return NextResponse.json({ error: parsedNameKana.error }, { status: 400 });
  }

  if (!isRank(rank)) {
    return NextResponse.json({ error: INVALID_RANK_MESSAGE }, { status: 400 });
  }

  if (
    attendanceName !== undefined &&
    attendanceName !== null &&
    (typeof attendanceName !== 'string' || attendanceName.length > ATTENDANCE_NAME_MAX_LENGTH)
  ) {
    return NextResponse.json({ error: '出欠表の名前の指定が不正です' }, { status: 400 });
  }

  if (isGuest !== undefined && typeof isGuest !== 'boolean') {
    return NextResponse.json({ error: INVALID_GUEST_MESSAGE }, { status: 400 });
  }

  // 所属かるた会名はゲストのときだけ保存する（ゲストでなければ送られてきても捨てるため，形は問わない）
  const guestOrg = isGuest ? parseGuestOrgName(guestOrgName) : { value: null };
  if ('error' in guestOrg) {
    return NextResponse.json({ error: guestOrg.error }, { status: 400 });
  }

  // 未指定時は DB の既定値と同じく true（アクティブ）として扱う
  if (isActive !== undefined && typeof isActive !== 'boolean') {
    return NextResponse.json({ error: INVALID_ACTIVE_MESSAGE }, { status: 400 });
  }

  const grade = await resolvePlayerGradeOption(supabase, session.orgId, gradeOptionId);
  if (grade instanceof NextResponse) return grade;

  const { data, error } = await supabase
    .from('players')
    .insert({
      org_id: session.orgId,
      name: parsedName.value,
      name_kana: parsedNameKana.value,
      rank,
      grade_option_id: grade.gradeOptionId,
      is_guest: isGuest ?? false,
      is_active: isActive ?? true,
      guest_org_name: guestOrg.value,
      updated_by: session.userId,
    })
    .select('*, grade_options(label, sort_order)')
    .single();

  if (error) {
    return serverError(error);
  }

  // 出欠の回答は master 以上しか書き換えられない（RLS）ため，選手を登録できるロールを確かめたうえで service role で書く
  const matchError = await rematchAttendanceResponses(createAdminClient(audit), session.orgId, [
    data.name,
    data.name_kana,
    ...(typeof attendanceName === 'string' ? [attendanceName] : []),
  ]);
  // 選手の登録は済んでいるため失敗にはしない（次の「最新を取り込む」で照合し直される）
  if (matchError) console.error('Failed to rematch attendance responses after creating player:', matchError);

  return NextResponse.json(data, { status: 201 });
}

