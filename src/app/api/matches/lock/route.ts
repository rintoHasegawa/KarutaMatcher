import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';

const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** 試合グループのロック状態を切り替える */
export async function PUT(request: NextRequest) {
  const supabase = createApiClient();
  const body = await request.json();

  const { date, matchNo, isLocked } = body;

  if (!date || typeof matchNo !== 'number' || typeof isLocked !== 'boolean') {
    return NextResponse.json({ error: 'パラメータが不正です' }, { status: 400 });
  }

  const { error } = await supabase
    .from('matches')
    .update({ is_locked: isLocked })
    .eq('org_id', ORG_ID)
    .eq('date', date)
    .eq('match_no', matchNo);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
