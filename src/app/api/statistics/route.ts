import { NextRequest, NextResponse } from 'next/server';

import { calculateStatistics } from '@/features/match-history/utils/statistics-calculator';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { applyDateRange } from '@/lib/supabase/query';


/** 選手ごとの統計データを取得する */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');
  const dateTo = searchParams.get('date_to');
  const activeFilter = searchParams.get('active') ?? 'all';

  // 対戦データを取得．直接対決等で対戦数が同じ相手の並びが読み込むたびに変わらないよう，順序を固定する（Issue #165）
  const matchQuery = applyDateRange(
    supabase
      .from('matches')
      .select('*')
      .eq('org_id', session.orgId)
      .order('date', { ascending: false })
      .order('match_no', { ascending: false })
      .order('id', { ascending: true }),
    dateFrom,
    dateTo,
  );

  const { data: matches, error: matchError } = await matchQuery;

  if (matchError) {
    return serverError(matchError);
  }

  // 選手データを取得（削除済みも含む、区分の sort_order も取得）
  let playerQuery = supabase
    .from('players')
    .select('*, grade_options(label, sort_order)')
    .eq('org_id', session.orgId);

  if (activeFilter === 'active') {
    playerQuery = playerQuery.eq('is_active', true);
  } else if (activeFilter === 'inactive') {
    playerQuery = playerQuery.eq('is_active', false);
  }

  const { data: players, error: playerError } = await playerQuery;

  if (playerError) {
    return serverError(playerError);
  }

  const statistics = calculateStatistics(matches ?? [], players ?? []);

  return NextResponse.json(statistics);
}
