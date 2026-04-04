import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';


/** 試合グループのロック状態を切り替える */
export async function PUT(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();

  const { date, matchNo, isLocked } = body;

  if (!date || typeof matchNo !== 'number' || typeof isLocked !== 'boolean') {
    return NextResponse.json({ error: 'パラメータが不正です' }, { status: 400 });
  }

  const { error } = await supabase
    .from('matches')
    .update({ is_locked: isLocked })
    .eq('org_id', session.orgId)
    .eq('date', date)
    .eq('match_no', matchNo);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
