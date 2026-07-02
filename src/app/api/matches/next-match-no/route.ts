import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';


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

  const { data, error } = await supabase
    .from('matches')
    .select('match_no')
    .eq('org_id', session.orgId)
    .eq('date', date)
    .order('match_no', { ascending: false })
    .limit(1);

  if (error) {
    return serverError(error);
  }

  const nextMatchNo = data.length > 0 ? data[0].match_no + 1 : 1;

  return NextResponse.json({ matchNo: nextMatchNo });
}
