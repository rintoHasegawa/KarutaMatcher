import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { requireAuth } from '@/lib/auth/session';


/** 休み履歴を取得する */
export async function GET(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;

  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');

  let query = supabase
    .from('match_rests')
    .select('player_id, date, match_no')
    .eq('org_id', session.orgId)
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
