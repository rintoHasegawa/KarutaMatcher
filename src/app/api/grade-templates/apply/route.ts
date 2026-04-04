import { NextRequest, NextResponse } from 'next/server';

import { GRADE_PRESETS } from '@/constants/grade';
import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';


/** プリセットテンプレートを適用する（コピーして org 所有にする） */
export async function POST(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();
  const { presetKey } = body;

  const preset = GRADE_PRESETS.find((p) => p.key === presetKey);
  if (!preset) {
    return NextResponse.json({ error: '無効なテンプレートです' }, { status: 400 });
  }

  // 現在のテンプレートを確認
  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('grade_template_id')
    .eq('id', session.orgId)
    .single();

  if (orgError) {
    return NextResponse.json({ error: orgError.message }, { status: 500 });
  }

  const oldTemplateId = org?.grade_template_id;

  // organizations の参照を先に外す（旧テンプレート削除のため）
  if (oldTemplateId) {
    const { error: clearError } = await supabase
      .from('organizations')
      .update({ grade_template_id: null })
      .eq('id', session.orgId);

    if (clearError) {
      return NextResponse.json({ error: clearError.message }, { status: 500 });
    }

    // 旧テンプレートを削除（CASCADE で options 削除、players の grade_option_id は SET NULL）
    await supabase.from('grade_templates').delete().eq('id', oldTemplateId);
  }

  // 新しいテンプレートを作成（org 所有）
  const { data: newTemplate, error: templateError } = await supabase
    .from('grade_templates')
    .insert({ name: preset.name, org_id: session.orgId })
    .select('id')
    .single();

  if (templateError || !newTemplate) {
    return NextResponse.json({ error: templateError?.message ?? 'テンプレート作成に失敗しました' }, { status: 500 });
  }

  // 区分選択肢をコピー挿入
  const options = preset.options.map((o) => ({
    template_id: newTemplate.id,
    label: o.label,
    sort_order: o.sortOrder,
  }));

  const { error: optionsError } = await supabase
    .from('grade_options')
    .insert(options);

  if (optionsError) {
    return NextResponse.json({ error: optionsError.message }, { status: 500 });
  }

  // organizations にテンプレートを紐付け
  const { error: updateError } = await supabase
    .from('organizations')
    .update({ grade_template_id: newTemplate.id })
    .eq('id', session.orgId);

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  // 全選手の grade_option_id を NULL にする
  await supabase
    .from('players')
    .update({ grade_option_id: null })
    .eq('org_id', session.orgId);

  return NextResponse.json({ templateId: newTemplate.id, name: preset.name });
}
