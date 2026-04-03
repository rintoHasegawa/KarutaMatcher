import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/**
 * 指定日の試合番号を詰める（歯抜け解消）
 * ボディ: { date: string }
 */
export async function PUT(request: NextRequest) {
  const supabase = createApiClient();
  const body = await request.json();
  const { date } = body;

  if (!date || typeof date !== 'string') {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
  }

  // その日の全試合番号を昇順で取得（重複排除）
  const { data: rows, error: fetchError } = await supabase
    .from('matches')
    .select('id, match_no')
    .eq('org_id', ORG_ID)
    .eq('date', date)
    .order('match_no', { ascending: true });

  if (fetchError) {
    return NextResponse.json({ error: fetchError.message }, { status: 500 });
  }

  if (!rows || rows.length === 0) {
    return NextResponse.json({ success: true });
  }

  // 試合番号ごとにグループ化して連番に振り直す
  const matchNos = [...new Set(rows.map((r) => r.match_no))].sort((a, b) => a - b);

  for (let i = 0; i < matchNos.length; i++) {
    const oldNo = matchNos[i];
    const newNo = i + 1;
    if (oldNo === newNo) continue;

    const { error: updateError } = await supabase
      .from('matches')
      .update({ match_no: newNo })
      .eq('org_id', ORG_ID)
      .eq('date', date)
      .eq('match_no', oldNo);

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }
  }

  return NextResponse.json({ success: true });
}
