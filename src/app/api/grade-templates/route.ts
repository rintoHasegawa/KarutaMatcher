import { NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';


/** かるた会の現在のテンプレート情報を取得する */
export async function GET() {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;

  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('grade_template_id')
    .eq('id', session.orgId)
    .single();

  if (orgError) {
    return NextResponse.json({ error: orgError.message }, { status: 500 });
  }

  if (!org?.grade_template_id) {
    return NextResponse.json(null);
  }

  const { data: template, error: templateError } = await supabase
    .from('grade_templates')
    .select('id, name')
    .eq('id', org.grade_template_id)
    .single();

  if (templateError) {
    return NextResponse.json({ error: templateError.message }, { status: 500 });
  }

  return NextResponse.json(template);
}

/** かるた会のテンプレートを削除する（区分なしにする） */
export async function DELETE() {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('grade_template_id')
    .eq('id', session.orgId)
    .single();

  if (orgError) {
    return NextResponse.json({ error: orgError.message }, { status: 500 });
  }

  const templateId = org?.grade_template_id;

  // organizations の参照を先に外す
  const { error: updateError } = await supabase
    .from('organizations')
    .update({ grade_template_id: null })
    .eq('id', session.orgId);

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  // テンプレートを削除（CASCADE で grade_options も削除、players の grade_option_id は SET NULL）
  if (templateId) {
    const { error: deleteError } = await supabase
      .from('grade_templates')
      .delete()
      .eq('id', templateId);

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500 });
    }
  }

  return NextResponse.json({ success: true });
}
