import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** 指定日の次の試合番号を返す */
export async function GET(request: NextRequest) {
  const supabase = createApiClient();
  const { searchParams } = request.nextUrl;

  const date = searchParams.get('date');

  if (!date) {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('matches')
    .select('match_no')
    .eq('org_id', ORG_ID)
    .eq('date', date)
    .order('match_no', { ascending: false })
    .limit(1);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const nextMatchNo = data.length > 0 ? data[0].match_no + 1 : 1;

  return NextResponse.json({ matchNo: nextMatchNo });
}
