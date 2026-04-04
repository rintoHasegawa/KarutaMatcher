import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';


/**
 * 指定日の試合番号を詰める（歯抜け解消）
 * ボディ: { date: string }
 */
export async function PUT(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();
  const { date } = body;

  if (!date || typeof date !== 'string') {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
  }

  // その日の全試合番号を昇順で取得（重複排除）
  const { data: rows, error: fetchError } = await supabase
    .from('matches')
    .select('id, match_no')
    .eq('org_id', session.orgId)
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
      .eq('org_id', session.orgId)
      .eq('date', date)
      .eq('match_no', oldNo);

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    // match_rests の試合番号も連動して更新
    await supabase
      .from('match_rests')
      .update({ match_no: newNo })
      .eq('org_id', session.orgId)
      .eq('date', date)
      .eq('match_no', oldNo);
  }

  // matches に存在しない試合番号の休みレコードを削除（試合全体削除時の連動）
  const remainingNos = new Set(matchNos.map((_, i) => i + 1));
  const { data: restRows } = await supabase
    .from('match_rests')
    .select('id, match_no')
    .eq('org_id', session.orgId)
    .eq('date', date);
  if (restRows) {
    const orphanIds = restRows.filter((r) => !remainingNos.has(r.match_no)).map((r) => r.id);
    if (orphanIds.length > 0) {
      await supabase.from('match_rests').delete().in('id', orphanIds);
    }
  }

  return NextResponse.json({ success: true });
}
