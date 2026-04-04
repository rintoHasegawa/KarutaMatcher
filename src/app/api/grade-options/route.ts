import { NextRequest, NextResponse } from 'next/server';

import { GRADE_LABEL_MAX_LENGTH } from '@/constants/grade';
import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';


/** かるた会の区分選択肢を取得する */
export async function GET() {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;

  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('grade_template_id')
    .eq('id', session.orgId)
    .single();

  if (orgError || !org?.grade_template_id) {
    return NextResponse.json([]);
  }

  const { data, error } = await supabase
    .from('grade_options')
    .select('*')
    .eq('template_id', org.grade_template_id)
    .order('sort_order', { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

/** 区分選択肢を追加する */
export async function POST(request: NextRequest) {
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

  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('grade_template_id')
    .eq('id', session.orgId)
    .single();

  if (orgError || !org?.grade_template_id) {
    return NextResponse.json({ error: 'テンプレートが設定されていません' }, { status: 400 });
  }

  // 現在の最大 sort_order を取得
  const { data: existing } = await supabase
    .from('grade_options')
    .select('sort_order')
    .eq('template_id', org.grade_template_id)
    .order('sort_order', { ascending: false })
    .limit(1);

  const nextOrder = (existing?.[0]?.sort_order ?? 0) + 1;

  const { data, error } = await supabase
    .from('grade_options')
    .insert({
      template_id: org.grade_template_id,
      label: label.trim(),
      sort_order: nextOrder,
    })
    .select('*')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data, { status: 201 });
}
