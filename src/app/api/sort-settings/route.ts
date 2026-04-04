import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';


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
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;

  const { data, error } = await supabase
    .from('organizations')
    .select('sort_order')
    .eq('id', session.orgId)
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ sortOrder: data.sort_order });
}

/** ソート順設定を更新する */
export async function PATCH(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();
  const { sortOrder } = body;

  if (!isValidSortOrder(sortOrder)) {
    return NextResponse.json({ error: 'ソート順が不正です' }, { status: 400 });
  }

  const { error } = await supabase
    .from('organizations')
    .update({ sort_order: sortOrder })
    .eq('id', session.orgId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
