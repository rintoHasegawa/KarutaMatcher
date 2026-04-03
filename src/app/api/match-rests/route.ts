import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** 休み履歴を取得する */
export async function GET(request: NextRequest) {
  const supabase = createApiClient();
  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');

  let query = supabase
    .from('match_rests')
    .select('player_id, date, match_no')
    .eq('org_id', ORG_ID)
    .order('date', { ascending: false })
    .order('match_no', { ascending: false });

  if (dateFrom) {
    query = query.gte('date', dateFrom);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}
