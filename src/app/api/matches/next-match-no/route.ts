import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { requireAuth } from '@/lib/auth/session';


/** 指定日の次の試合番号を返す */
export async function GET(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;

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
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const nextMatchNo = data.length > 0 ? data[0].match_no + 1 : 1;

  return NextResponse.json({ matchNo: nextMatchNo });
}
