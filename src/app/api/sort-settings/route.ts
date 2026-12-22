import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { updateOrganization } from '@/lib/supabase/organization';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';


const VALID_FIELDS = ['name', 'rank', 'grade'];

function isValidSortOrder(arr: unknown): arr is string[] {
  return (
    Array.isArray(arr) &&
    arr.length === VALID_FIELDS.length &&
    arr.every((v) => VALID_FIELDS.includes(v as string)) &&
    new Set(arr).size === arr.length
  );
}

/** ソート順設定を取得する */
export async function GET() {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { data, error } = await supabase
    .from('organizations')
    .select('sort_order')
    .eq('id', session.orgId)
    .single();

  if (error) {
    return serverError(error);
  }

  return NextResponse.json({ sortOrder: data.sort_order });
}

/** ソート順設定を更新する */
export async function PATCH(request: NextRequest) {
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { sortOrder } = body;

  if (!isValidSortOrder(sortOrder)) {
    return NextResponse.json({ error: 'ソート順が不正です' }, { status: 400 });
  }

  const { error } = await updateOrganization(supabase, session.orgId, { sort_order: sortOrder });

  if (error) {
    return serverError(error);
  }

  return NextResponse.json({ success: true });
}
