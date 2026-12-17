import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { fetchOrgStatistics } from '@/lib/supabase/statistics';


/** 選手ごとの統計データを取得する */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { searchParams } = request.nextUrl;

  const { statistics, error } = await fetchOrgStatistics(supabase, session.orgId, {
    dateFrom: searchParams.get('date_from'),
    dateTo: searchParams.get('date_to'),
    activeFilter: searchParams.get('active') ?? 'all',
  });

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(statistics);
}
