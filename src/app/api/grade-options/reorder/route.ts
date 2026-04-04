import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';

/** 区分選択肢の並び順を一括更新する */
export async function PUT(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();
  const { orderedIds } = body;

  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return NextResponse.json({ error: '並び順データが不正です' }, { status: 400 });
  }

  // 順番に sort_order を更新
  for (let i = 0; i < orderedIds.length; i++) {
    const { error } = await supabase
      .from('grade_options')
      .update({ sort_order: i + 1 })
      .eq('id', orderedIds[i]);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  return NextResponse.json({ success: true });
}
