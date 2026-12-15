import { NextRequest, NextResponse } from 'next/server';

import { PLAYER_NAME_MAX_LENGTH, PLAYER_NAME_KANA_MAX_LENGTH } from '@/constants/player';
import { RANKS } from '@/constants/rank';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { isOrgGradeOption } from '@/lib/supabase/organization';
import { WRITE_ROLES } from '@/lib/auth/session';
import { isUuid } from '@/utils/uuid';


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

  const search = searchParams.get('search') ?? '';
  const sortField = searchParams.get('sort_field') ?? 'name';
  const sortOrder = searchParams.get('sort_order') ?? 'asc';
  const activeFilter = searchParams.get('active') ?? 'active';
  const includeDeleted = searchParams.get('include_deleted') === '1';

  let query = supabase
    .from('players')
    .select('*, grade_options(label, sort_order)')
    .eq('org_id', session.orgId);

  if (!includeDeleted) {
    query = query.is('deleted_at', null);
  }

  if (activeFilter === 'active') {
    query = query.eq('is_active', true);
  } else if (activeFilter === 'inactive') {
    query = query.eq('is_active', false);
  }

  if (search) {
    const pattern = buildIlikePattern(search);
    query = query.or(`name.ilike.${pattern},name_kana.ilike.${pattern}`);
  }

  if (sortField !== 'grade') {
    const column = parseSortColumn(sortField);
    query = query.order(column, { ascending: sortOrder === 'asc' });
  }

  const { data, error } = await query;

  if (error) {
    return serverError(error);
  }

  // 区分順: grade_options.sort_order でソート（設定画面と同じ順番）
  if (sortField === 'grade' && data) {
    data.sort((a, b) => {
      const aOrder = (a.grade_options as { sort_order?: number } | null)?.sort_order ?? Infinity;
      const bOrder = (b.grade_options as { sort_order?: number } | null)?.sort_order ?? Infinity;
      return aOrder - bOrder;
    });
  }

  return NextResponse.json(data);
}

/** 選手を新規登録する */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = await request.json();

  const { name, nameKana, rank, gradeOptionId, isGuest, isActive, guestOrgName } = body;

  if (!name || typeof name !== 'string' || name.trim() === '') {
    return NextResponse.json({ error: '名前は必須です' }, { status: 400 });
  }

  if (name.trim().length > PLAYER_NAME_MAX_LENGTH) {
    return NextResponse.json({ error: `名前は${PLAYER_NAME_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  if (!nameKana || typeof nameKana !== 'string' || nameKana.trim() === '') {
    return NextResponse.json({ error: 'ナマエ（カナ）は必須です' }, { status: 400 });
  }

  if (nameKana.trim().length > PLAYER_NAME_KANA_MAX_LENGTH) {
    return NextResponse.json({ error: `ナマエ（カナ）は${PLAYER_NAME_KANA_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  if (!rank || !RANKS.includes(rank)) {
    return NextResponse.json({ error: '級が不正です' }, { status: 400 });
  }

  // 未指定時は DB の既定値と同じく true（アクティブ）として扱う
  if (isActive !== undefined && typeof isActive !== 'boolean') {
    return NextResponse.json({ error: 'アクティブの指定が不正です' }, { status: 400 });
  }

  // 区分は未指定（null・空）なら未設定。指定されていれば、この会のテンプレートの区分かを確かめる
  // （RLS は所属するどの会のテンプレートの区分も通すため）
  // UUID の形でない ID は DB に問い合わせると 500 になるため、ここで弾く
  if (gradeOptionId !== undefined && gradeOptionId !== null && gradeOptionId !== '' && !isUuid(gradeOptionId)) {
    return NextResponse.json({ error: '区分の指定が不正です' }, { status: 400 });
  }

  const gradeId: string | null = gradeOptionId || null;

  if (gradeId) {
    const { owned, error: gradeError } = await isOrgGradeOption(supabase, session.orgId, gradeId);

    if (gradeError) {
      return serverError(gradeError);
    }

    if (!owned) {
      return NextResponse.json({ error: '区分の指定が不正です' }, { status: 400 });
    }
  }

  const { data, error } = await supabase
    .from('players')
    .insert({
      org_id: session.orgId,
      name: name.trim(),
      name_kana: nameKana.trim(),
      rank,
      grade_option_id: gradeId,
      is_guest: isGuest ?? false,
      is_active: isActive ?? true,
      guest_org_name: isGuest ? guestOrgName?.trim() || null : null,
      updated_by: session.userId,
    })
    .select('*, grade_options(label, sort_order)')
    .single();

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(data, { status: 201 });
}

/**
 * ユーザー入力を PostgREST の `or()` に渡す ilike パターンへ安全に変換する。
 *
 * `or()` の引数はカンマ・括弧・ドットで構造化されたフィルタDSL文字列のため、
 * 生の入力を埋め込むと `,`/`(`/`)` で追加条件を注入されうる（フィルタ注入）。
 * また `%`/`_` は LIKE のワイルドカードとして解釈されてしまう。
 *
 * 対策として:
 * 1. LIKE メタ文字（\ % _）をバックスラッシュでエスケープしリテラル化する
 * 2. 値全体をダブルクォートで囲み、フィルタDSLの区切り文字（, ( ) .）を無効化する
 *
 * PostgREST のクォート値内では `\` と `"` をバックスラッシュでエスケープする必要があるため、
 * 手順1で入れたバックスラッシュも含めて `\` を二重化し、`"` をエスケープする。
 */
function buildIlikePattern(search: string): string {
  const likeEscaped = search
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
  const quoteEscaped = likeEscaped.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"%${quoteEscaped}%"`;
}

function parseSortColumn(sortField: string): string {
  switch (sortField) {
    case 'rank':
      return 'rank';
    case 'grade':
      return 'grade_option_id';
    default:
      return 'name_kana';
  }
}
