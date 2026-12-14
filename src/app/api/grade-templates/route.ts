import { NextResponse } from 'next/server';

import { fetchOrgTemplateId, updateOrganization } from '@/lib/supabase/organization';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';


/** かるた会の現在のテンプレート情報を取得する */
export async function GET() {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, session.orgId);

  if (orgError) {
    return serverError(orgError);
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
    return serverError(templateError);
  }

  return NextResponse.json(template);
}

/** かるた会のテンプレートを削除する（区分なしにする） */
export async function DELETE() {
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, session.orgId);

  if (orgError) {
    return serverError(orgError);
  }

  // organizations の参照を先に外す
  const { error: updateError } = await updateOrganization(supabase, session.orgId, {
    grade_template_id: null,
  });

  if (updateError) {
    return serverError(updateError);
  }

  // テンプレートを削除（CASCADE で grade_options も削除、players の grade_option_id は SET NULL）
  if (templateId) {
    const { error: deleteError } = await supabase
      .from('grade_templates')
      .delete()
      .eq('id', templateId);

    if (deleteError) {
      return serverError(deleteError);
    }
  }

  return NextResponse.json({ success: true });
}
