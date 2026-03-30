import { NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** かるた会の区分選択肢を取得する */
export async function GET() {
  const supabase = createApiClient();

  // かるた会の grade_template_id を取得
  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('grade_template_id')
    .eq('id', ORG_ID)
    .single();

  if (orgError || !org?.grade_template_id) {
    return NextResponse.json([]);
  }

  const { data, error } = await supabase
    .from('grade_options')
    .select('*')
    .eq('template_id', org.grade_template_id)
    .order('sort_order', { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}
