import { NextRequest, NextResponse } from 'next/server';

import { GRADE_PRESETS } from '@/constants/grade';
import { fetchOrgTemplateId, updateOrganization } from '@/lib/supabase/organization';
import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';


/** プリセットテンプレートを適用する（コピーして org 所有にする） */
export async function POST(request: NextRequest) {
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { presetKey } = body;

  const preset = GRADE_PRESETS.find((p) => p.key === presetKey);
  if (!preset) {
    return NextResponse.json({ error: '無効なテンプレートです' }, { status: 400 });
  }

  // 現在のテンプレートを確認
  const { templateId: oldTemplateId, error: orgError } = await fetchOrgTemplateId(
    supabase,
    session.orgId,
  );

  if (orgError) {
    return serverError(orgError);
  }

  // organizations の参照を先に外す（旧テンプレート削除のため）
  if (oldTemplateId) {
    const { error: clearError } = await updateOrganization(supabase, session.orgId, {
      grade_template_id: null,
    });

    if (clearError) {
      return serverError(clearError);
    }

    // 旧テンプレートを削除（CASCADE で options 削除、players の grade_option_id は SET NULL）
    const { error: deleteError } = await supabase
      .from('grade_templates')
      .delete()
      .eq('id', oldTemplateId);

    if (deleteError) {
      return serverError(deleteError);
    }
  }

  // 新しいテンプレートを作成（org 所有）
  const { data: newTemplate, error: templateError } = await supabase
    .from('grade_templates')
    .insert({ name: preset.name, org_id: session.orgId })
    .select('id')
    .single();

  if (templateError || !newTemplate) {
    return serverError(templateError ?? { message: 'grade_templates insert returned no row' });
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
    return serverError(optionsError);
  }

  // organizations にテンプレートを紐付け
  const { error: updateError } = await updateOrganization(supabase, session.orgId, {
    grade_template_id: newTemplate.id,
  });

  if (updateError) {
    return serverError(updateError);
  }

  // 全選手の grade_option_id を NULL にする
  const { error: playersError } = await supabase
    .from('players')
    .update({ grade_option_id: null })
    .eq('org_id', session.orgId);

  if (playersError) {
    return serverError(playersError);
  }

  return NextResponse.json({ templateId: newTemplate.id, name: preset.name });
}
