import { NextRequest, NextResponse } from 'next/server';

import { GRADE_LABEL_MAX_LENGTH } from '@/constants/grade';
import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { fetchOrgTemplateId } from '@/lib/supabase/organization';
import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { WRITE_ROLES } from '@/lib/auth/session';
import { isUuid } from '@/utils/uuid';

type Params = { params: Promise<{ id: string }> };

const NOT_FOUND_MESSAGE = '区分選択肢が見つかりません';

/**
 * 区分選択肢を更新する．
 * ボディに expectedLabel（編集を始めたときの名前）を付けると，ほかの人が先に別の名前に変えていたときは
 * 何も変えずに 409 { error, current: 今の名前 } を返す
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しない選択肢として 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { label, expectedLabel } = body;

  if (expectedLabel !== undefined && typeof expectedLabel !== 'string') {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  if (!label || typeof label !== 'string' || label.trim() === '') {
    return NextResponse.json({ error: '区分名は必須です' }, { status: 400 });
  }

  if (label.trim().length > GRADE_LABEL_MAX_LENGTH) {
    return NextResponse.json({ error: `区分名は${GRADE_LABEL_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  // grade_options は org_id を持たないため，x-org-id のかるた会が使うテンプレートで絞り込む
  // （RLS は所属するどの会のテンプレートの選択肢も更新できる）
  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, session.orgId);

  if (orgError) {
    return serverError(orgError);
  }

  if (!templateId) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const newLabel = label.trim();
  let query = supabase
    .from('grade_options')
    .update({ label: newLabel })
    .eq('id', id)
    .eq('template_id', templateId);
  // 比較と更新の間にほかの保存が挟まらないよう，変える前の名前を UPDATE の条件にする
  if (expectedLabel !== undefined) query = query.eq('label', expectedLabel);
  const { data, error } = await query.select('*').maybeSingle();

  if (error) {
    return serverError(error);
  }

  if (!data && expectedLabel !== undefined) {
    const { data: current, error: currentError } = await supabase
      .from('grade_options')
      .select('*')
      .eq('id', id)
      .eq('template_id', templateId)
      .maybeSingle();
    if (currentError) return serverError(currentError);
    // 同じ名前に変えられていた・名前を変えずに保存を押したときは，今の名前のままでよい
    if (current && (current.label === newLabel || newLabel === expectedLabel.trim())) {
      return NextResponse.json(current);
    }
    if (current) {
      return NextResponse.json(
        { error: EDIT_CONFLICT_MESSAGES.changedByOthers, current: current.label },
        { status: 409 },
      );
    }
  }

  // 0 件（別の会の選択肢・存在しない）は 404
  if (!data) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  return NextResponse.json(data);
}

/** 区分選択肢を削除する（players の grade_option_id は SET NULL） */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しない選択肢として 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, session.orgId);

  if (orgError) {
    return serverError(orgError);
  }

  if (!templateId) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const { data, error } = await supabase
    .from('grade_options')
    .delete()
    .eq('id', id)
    .eq('template_id', templateId)
    .select('id');

  if (error) {
    return serverError(error);
  }

  // 0 件（別の会の選択肢・存在しない）は 404
  if (!data || data.length === 0) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
