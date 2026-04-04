import { NextRequest, NextResponse } from 'next/server';

import { GRADE_LABEL_MAX_LENGTH } from '@/constants/grade';
import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';

type Params = { params: Promise<{ id: string }> };

/** 区分選択肢を更新する */
export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();
  const { label } = body;

  if (!label || typeof label !== 'string' || label.trim() === '') {
    return NextResponse.json({ error: '区分名は必須です' }, { status: 400 });
  }

  if (label.trim().length > GRADE_LABEL_MAX_LENGTH) {
    return NextResponse.json({ error: `区分名は${GRADE_LABEL_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('grade_options')
    .update({ label: label.trim() })
    .eq('id', id)
    .select('*')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

/** 区分選択肢を削除する（players の grade_option_id は SET NULL） */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const { error } = await supabase
    .from('grade_options')
    .delete()
    .eq('id', id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
