import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { applyDateRange } from '@/lib/supabase/query';


/** 休み履歴を取得する */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');

  const query = applyDateRange(
    supabase
      .from('match_rests')
      .select('player_id, date, match_no')
      .eq('org_id', session.orgId)
      .order('date', { ascending: false })
      .order('match_no', { ascending: false }),
    dateFrom,
  );

  const { data, error } = await query;

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(data);
}
