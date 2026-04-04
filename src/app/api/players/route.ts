import { NextRequest, NextResponse } from 'next/server';

import { PLAYER_NAME_MAX_LENGTH, PLAYER_NAME_KANA_MAX_LENGTH } from '@/constants/player';
import { RANKS } from '@/constants/rank';
import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';


/** 選手一覧を取得する */
export async function GET(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;

  const { searchParams } = request.nextUrl;

  const search = searchParams.get('search') ?? '';
  const sortField = searchParams.get('sort_field') ?? 'name';
  const sortOrder = searchParams.get('sort_order') ?? 'asc';
  const activeFilter = searchParams.get('active') ?? 'active';

  let query = supabase
    .from('players')
    .select('*, grade_options(label, sort_order)')
    .eq('org_id', session.orgId)
    .is('deleted_at', null);

  if (activeFilter === 'active') {
    query = query.eq('is_active', true);
  } else if (activeFilter === 'inactive') {
    query = query.eq('is_active', false);
  }

  if (search) {
    query = query.or(`name.ilike.%${search}%,name_kana.ilike.%${search}%`);
  }

  if (sortField !== 'grade') {
    const column = parseSortColumn(sortField);
    query = query.order(column, { ascending: sortOrder === 'asc' });
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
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
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();

  const { name, nameKana, rank, gradeOptionId, isGuest, guestOrgName } = body;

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

  const { data, error } = await supabase
    .from('players')
    .insert({
      org_id: session.orgId,
      name: name.trim(),
      name_kana: nameKana.trim(),
      rank,
      grade_option_id: gradeOptionId ?? null,
      is_guest: isGuest ?? false,
      guest_org_name: isGuest ? guestOrgName?.trim() || null : null,
      updated_by: session.userId,
    })
    .select('*, grade_options(label, sort_order)')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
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
