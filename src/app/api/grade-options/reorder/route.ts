import { NextRequest, NextResponse } from 'next/server';

import { fetchOrgTemplateId } from '@/lib/supabase/organization';
import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { WRITE_ROLES } from '@/lib/auth/session';
import { isUuid } from '@/utils/uuid';

/** 区分選択肢の並び順を一括更新する */
export async function PUT(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { orderedIds } = body;

  // 同じ ID が重複すると sort_order が重複するため弾く．UUID の形でない ID は DB に渡すと 500 になるため先に弾く
  if (
    !Array.isArray(orderedIds) ||
    orderedIds.length === 0 ||
    !orderedIds.every(isUuid) ||
    new Set(orderedIds).size !== orderedIds.length
  ) {
    return NextResponse.json({ error: '並び順データが不正です' }, { status: 400 });
  }

  // grade_options は org_id を持たないため，x-org-id のかるた会が使うテンプレートで絞り込む
  // （RLS は所属するどの会のテンプレートの選択肢も更新できる）
  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, session.orgId);

  if (orgError) {
    return serverError(orgError);
  }

  if (!templateId) {
    return NextResponse.json({ error: '区分選択肢が見つかりません' }, { status: 404 });
  }

  // 更新を始める前に，全 ID がこの会のテンプレートの選択肢かを確かめる
  // （途中で別の会の ID に当たって一部だけ並び替わるのを防ぐ）
  const uniqueIds = new Set(orderedIds);
  const { data: owned, error: ownedError } = await supabase
    .from('grade_options')
    .select('id')
    .eq('template_id', templateId)
    .in('id', [...uniqueIds]);

  if (ownedError) {
    return serverError(ownedError);
  }

  if (!owned || owned.length !== uniqueIds.size) {
    return NextResponse.json({ error: '区分選択肢が見つかりません' }, { status: 404 });
  }

  // 順番に sort_order を更新（template_id 条件は多層防御）
  for (let i = 0; i < orderedIds.length; i++) {
    const { error } = await supabase
      .from('grade_options')
      .update({ sort_order: i + 1 })
      .eq('id', orderedIds[i])
      .eq('template_id', templateId);

    if (error) {
      return serverError(error);
    }
  }

  return NextResponse.json({ success: true });
}
