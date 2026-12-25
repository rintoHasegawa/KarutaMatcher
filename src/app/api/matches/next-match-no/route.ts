import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_DATE_MESSAGE, isDateString } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { fetchNextMatchNo } from '@/lib/supabase/match';


/** 指定日の次の試合番号を返す */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { searchParams } = request.nextUrl;

  const date = searchParams.get('date');

  if (!date) {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
  }

  if (!isDateString(date)) {
    return NextResponse.json({ error: INVALID_DATE_MESSAGE }, { status: 400 });
  }

  const { matchNo, error } = await fetchNextMatchNo(supabase, session.orgId, date);

  if (error) {
    return serverError(error);
  }

  return NextResponse.json({ matchNo });
}
