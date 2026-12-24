import { NextRequest, NextResponse } from 'next/server';

import { GRADE_LABEL_MAX_LENGTH } from '@/constants/grade';
import { fetchOrgTemplateId } from '@/lib/supabase/organization';
import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { WRITE_ROLES } from '@/lib/auth/session';


/** かるた会の区分選択肢を取得する */
export async function GET() {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, session.orgId);

  if (orgError) {
    return serverError(orgError);
  }

  if (!templateId) {
    return NextResponse.json([]);
  }

  const { data, error } = await supabase
    .from('grade_options')
    .select('*')
    .eq('template_id', templateId)
    .order('sort_order', { ascending: true });

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(data);
}

/** 区分選択肢を追加する */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { label } = body;

  if (!label || typeof label !== 'string' || label.trim() === '') {
    return NextResponse.json({ error: '区分名は必須です' }, { status: 400 });
  }

  if (label.trim().length > GRADE_LABEL_MAX_LENGTH) {
    return NextResponse.json({ error: `区分名は${GRADE_LABEL_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, session.orgId);

  if (orgError) {
    return serverError(orgError);
  }

  if (!templateId) {
    return NextResponse.json({ error: 'テンプレートが設定されていません' }, { status: 400 });
  }

  // 現在の最大 sort_order を取得
  const { data: existing, error: existingError } = await supabase
    .from('grade_options')
    .select('sort_order')
    .eq('template_id', templateId)
    .order('sort_order', { ascending: false })
    .limit(1);

  if (existingError) {
    return serverError(existingError);
  }

  const nextOrder = (existing?.[0]?.sort_order ?? 0) + 1;

  const { data, error } = await supabase
    .from('grade_options')
    .insert({
      template_id: templateId,
      label: label.trim(),
      sort_order: nextOrder,
    })
    .select('*')
    .single();

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(data, { status: 201 });
}
