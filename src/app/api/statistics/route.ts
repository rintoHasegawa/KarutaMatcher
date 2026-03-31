import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { calculateStatistics } from '@/features/match-history/utils/statistics-calculator';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** 選手ごとの統計データを取得する */
export async function GET(request: NextRequest) {
  const supabase = createApiClient();
  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');
  const dateTo = searchParams.get('date_to');
  const activeFilter = searchParams.get('active') ?? 'all';

  // 対戦データを取得
  let matchQuery = supabase
    .from('matches')
    .select('*')
    .eq('org_id', ORG_ID)
    .order('date', { ascending: false });

  if (dateFrom) {
    matchQuery = matchQuery.gte('date', dateFrom);
  }
  if (dateTo) {
    matchQuery = matchQuery.lte('date', dateTo);
  }

  const { data: matches, error: matchError } = await matchQuery;

  if (matchError) {
    return NextResponse.json({ error: matchError.message }, { status: 500 });
  }

  // 選手データを取得（削除済みも含む、区分の sort_order も取得）
  let playerQuery = supabase
    .from('players')
    .select('*, grade_options(label, sort_order)')
    .eq('org_id', ORG_ID);

  if (activeFilter === 'active') {
    playerQuery = playerQuery.eq('is_active', true);
  } else if (activeFilter === 'inactive') {
    playerQuery = playerQuery.eq('is_active', false);
  }

  const { data: players, error: playerError } = await playerQuery;

  if (playerError) {
    return NextResponse.json({ error: playerError.message }, { status: 500 });
  }

  const statistics = calculateStatistics(matches ?? [], players ?? []);

  return NextResponse.json(statistics);
}
