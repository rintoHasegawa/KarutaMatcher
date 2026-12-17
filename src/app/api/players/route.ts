import { NextRequest, NextResponse } from 'next/server';

import { PLAYER_NAME_MAX_LENGTH, PLAYER_NAME_KANA_MAX_LENGTH } from '@/constants/player';
import { RANKS } from '@/constants/rank';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { isOrgGradeOption } from '@/lib/supabase/organization';
import { WRITE_ROLES } from '@/lib/auth/session';
import { isHiraganaOnly, toHiragana } from '@/utils/kana';
import { createPlayerKeywordMatcher } from '@/utils/player-search';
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

  // 空白だけのキーワードは検索なしとして扱う
  const search = (searchParams.get('search') ?? '').trim();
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

  if (sortField !== 'grade') {
    const column = parseSortColumn(sortField);
    query = query.order(column, { ascending: sortOrder === 'asc' });
  }

  const { data, error } = await query;

  if (error) {
    return serverError(error);
  }

  // ローマ字・長音の表記ゆれを含む照合は SQL の ilike では表せないため，
  // 会の選手を取得してから画面側と同じ照合ロジックで絞り込む（1 つの会の選手数は多くない）
  const players = search && data ? data.filter(createPlayerKeywordMatcher(search)) : data;

  // 区分順: grade_options.sort_order でソート（設定画面と同じ順番）
  if (sortField === 'grade' && players) {
    players.sort((a, b) => {
      const aOrder = (a.grade_options as { sort_order?: number } | null)?.sort_order ?? Infinity;
      const bOrder = (b.grade_options as { sort_order?: number } | null)?.sort_order ?? Infinity;
      return aOrder - bOrder;
    });
  }

  return NextResponse.json(players);
}

/** 選手を新規登録する */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = await request.json();

  const { name, nameKana: rawNameKana, rank, gradeOptionId, isGuest, isActive, guestOrgName } = body;
  // 読みはひらがなで保存する．カタカナで送られてきた場合（古い画面・API の直接利用）はひらがなに直してから検証する
  const nameKana = typeof rawNameKana === 'string' ? toHiragana(rawNameKana.trim()) : rawNameKana;

  if (!name || typeof name !== 'string' || name.trim() === '') {
    return NextResponse.json({ error: '名前は必須です' }, { status: 400 });
  }

  if (name.trim().length > PLAYER_NAME_MAX_LENGTH) {
    return NextResponse.json({ error: `名前は${PLAYER_NAME_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  if (!nameKana || typeof nameKana !== 'string' || nameKana === '') {
    return NextResponse.json({ error: 'よみは必須です' }, { status: 400 });
  }

  if (nameKana.length > PLAYER_NAME_KANA_MAX_LENGTH) {
    return NextResponse.json({ error: `よみは${PLAYER_NAME_KANA_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  if (!isHiraganaOnly(nameKana)) {
    return NextResponse.json({ error: 'よみはひらがなで入力してください' }, { status: 400 });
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
      name_kana: nameKana,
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
