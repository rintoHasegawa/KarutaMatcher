import { NextRequest, NextResponse } from 'next/server';

import { RANKS } from '@/constants/rank';
import { createApiClient } from '@/lib/supabase/api';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = '00000000-0000-0000-0000-000000000001';

/** 選手一覧を取得する */
export async function GET(request: NextRequest) {
  const supabase = createApiClient();
  const { searchParams } = request.nextUrl;

  const search = searchParams.get('search') ?? '';
  const sort = searchParams.get('sort') ?? 'name_asc';

  let query = supabase
    .from('players')
    .select('*, grade_options(label)')
    .eq('org_id', ORG_ID)
    .is('deleted_at', null);

  if (search) {
    query = query.ilike('name', `%${search}%`);
  }

  const [sortColumn, sortDirection] = parseSortOption(sort);
  query = query.order(sortColumn, { ascending: sortDirection === 'asc' });

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

/** 選手を新規登録する */
export async function POST(request: NextRequest) {
  const supabase = createApiClient();
  const body = await request.json();

  const { name, rank, gradeOptionId, isGuest, guestOrgName } = body;

  if (!name || typeof name !== 'string' || name.trim() === '') {
    return NextResponse.json({ error: '名前は必須です' }, { status: 400 });
  }

  if (!rank || !RANKS.includes(rank)) {
    return NextResponse.json({ error: '級が不正です' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('players')
    .insert({
      org_id: ORG_ID,
      name: name.trim(),
      rank,
      grade_option_id: gradeOptionId ?? null,
      is_guest: isGuest ?? false,
      guest_org_name: isGuest ? guestOrgName?.trim() || null : null,
    })
    .select('*, grade_options(label)')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data, { status: 201 });
}

function parseSortOption(sort: string): [string, string] {
  switch (sort) {
    case 'name_desc':
      return ['name', 'desc'];
    case 'rank_asc':
      return ['rank', 'asc'];
    case 'rank_desc':
      return ['rank', 'desc'];
    default:
      return ['name', 'asc'];
  }
}
