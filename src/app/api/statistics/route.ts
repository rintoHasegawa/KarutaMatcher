import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_DATE_MESSAGE, isDateFilter } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { fetchOrgStatistics } from '@/lib/supabase/statistics';


/** 選手ごとの統計データを取得する */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');
  const dateTo = searchParams.get('date_to');
  if (!isDateFilter(dateFrom) || !isDateFilter(dateTo)) {
    return NextResponse.json({ error: INVALID_DATE_MESSAGE }, { status: 400 });
  }

  const { statistics, error } = await fetchOrgStatistics(supabase, session.orgId, {
    dateFrom,
    dateTo,
    activeFilter: searchParams.get('active') ?? 'all',
    includeRests: true,
  });

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(statistics);
}
