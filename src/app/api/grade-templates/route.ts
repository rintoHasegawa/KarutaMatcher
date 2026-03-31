import { NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** かるた会の現在のテンプレート情報を取得する */
export async function GET() {
  const supabase = createApiClient();

  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('grade_template_id')
    .eq('id', ORG_ID)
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
  const supabase = createApiClient();

  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('grade_template_id')
    .eq('id', ORG_ID)
    .single();

  if (orgError) {
    return NextResponse.json({ error: orgError.message }, { status: 500 });
  }

  const templateId = org?.grade_template_id;

  // organizations の参照を先に外す
  const { error: updateError } = await supabase
    .from('organizations')
    .update({ grade_template_id: null })
    .eq('id', ORG_ID);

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
