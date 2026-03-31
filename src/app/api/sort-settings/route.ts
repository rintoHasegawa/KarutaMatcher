import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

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
    .select('match_sort_order, statistics_sort_order')
    .eq('id', ORG_ID)
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    matchSortOrder: data.match_sort_order,
    statisticsSortOrder: data.statistics_sort_order,
  });
}

/** ソート順設定を更新する */
export async function PATCH(request: NextRequest) {
  const supabase = createApiClient();
  const body = await request.json();
  const { matchSortOrder, statisticsSortOrder } = body;

  const updateData: Record<string, unknown> = {};

  if (matchSortOrder !== undefined) {
    if (!isValidSortOrder(matchSortOrder)) {
      return NextResponse.json({ error: 'ソート順が不正です' }, { status: 400 });
    }
    updateData.match_sort_order = matchSortOrder;
  }

  if (statisticsSortOrder !== undefined) {
    if (!isValidSortOrder(statisticsSortOrder)) {
      return NextResponse.json({ error: 'ソート順が不正です' }, { status: 400 });
    }
    updateData.statistics_sort_order = statisticsSortOrder;
  }

  if (Object.keys(updateData).length === 0) {
    return NextResponse.json({ error: '更新データがありません' }, { status: 400 });
  }

  const { error } = await supabase
    .from('organizations')
    .update(updateData)
    .eq('id', ORG_ID);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
