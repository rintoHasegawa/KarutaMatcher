import { NextResponse } from 'next/server';

import { fetchOrgTemplateId } from '@/lib/supabase/organization';
import { authenticate } from '@/lib/auth/authenticate';
import { WRITE_ROLES } from '@/lib/auth/session';


/** かるた会の現在のテンプレート情報を取得する */
export async function GET() {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, session.orgId);

  if (orgError) {
    return NextResponse.json({ error: orgError.message }, { status: 500 });
  }

  if (!templateId) {
    return NextResponse.json(null);
  }

  const { data: template, error: templateError } = await supabase
    .from('grade_templates')
    .select('id, name')
    .eq('id', templateId)
    .single();

  if (templateError) {
    return NextResponse.json({ error: templateError.message }, { status: 500 });
  }

  return NextResponse.json(template);
}

/** かるた会のテンプレートを削除する（区分なしにする） */
export async function DELETE() {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, session.orgId);

  if (orgError) {
    return NextResponse.json({ error: orgError.message }, { status: 500 });
  }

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
