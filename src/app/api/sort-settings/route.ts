import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { ORG_ID } from '@/constants/api';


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
  const supabase = createApiClient();

  const { data, error } = await supabase
    .from('organizations')
    .select('sort_order')
    .eq('id', ORG_ID)
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ sortOrder: data.sort_order });
}

/** ソート順設定を更新する */
export async function PATCH(request: NextRequest) {
  const supabase = createApiClient();
  const body = await request.json();
  const { sortOrder } = body;

  if (!isValidSortOrder(sortOrder)) {
    return NextResponse.json({ error: 'ソート順が不正です' }, { status: 400 });
  }

  const { error } = await supabase
    .from('organizations')
    .update({ sort_order: sortOrder })
    .eq('id', ORG_ID);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
