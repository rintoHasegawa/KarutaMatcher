import { NextRequest, NextResponse } from 'next/server';

import { ORG_NAME_MAX_LENGTH } from '@/constants/organization';
import { createAdminClient } from '@/lib/supabase/admin';
import { createApiClient } from '@/lib/supabase/api';

/**
 * かるた会作成: 認証済みユーザーを master として org に紐付ける。
 * 認証は Google OAuth / マジックリンクで完了済みの前提（auth ユーザーはここでは作らない）。
 */
export async function POST(request: NextRequest) {
  // 認証済みユーザーを Cookie のセッションから取得する（信頼境界での本人確認）
  const supabase = await createApiClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  const body = await request.json();
  const { orgName } = body;

  // バリデーション
  if (!orgName || typeof orgName !== 'string' || orgName.trim() === '') {
    return NextResponse.json({ error: 'かるた会名は必須です' }, { status: 400 });
  }

  if (orgName.trim().length > ORG_NAME_MAX_LENGTH) {
    return NextResponse.json(
      { error: `かるた会名は${ORG_NAME_MAX_LENGTH}文字以内で入力してください` },
      { status: 400 },
    );
  }

  const admin = createAdminClient();

  // 既に所属がある場合は二重登録を防ぐ
  const { data: existingUser } = await admin
    .from('users')
    .select('id')
    .eq('id', user.id)
    .single();

  if (existingUser) {
    return NextResponse.json({ error: '既にかるた会に所属しています' }, { status: 409 });
  }

  // 1. かるた会を作成
  const { data: org, error: orgError } = await admin
    .from('organizations')
    .insert({ name: orgName.trim() })
    .select('id')
    .single();

  if (orgError) {
    console.error('Failed to create organization:', orgError);
    return NextResponse.json({ error: 'かるた会の作成に失敗しました' }, { status: 500 });
  }

  // 2. users テーブルに master として登録
  const { error: userError } = await admin.from('users').insert({
    id: user.id,
    org_id: org.id,
    role: 'master',
  });

  if (userError) {
    // ロールバック: auth ユーザーは自前で作っていないため org のみ削除する
    await admin.from('organizations').delete().eq('id', org.id);
    console.error('Failed to create user row:', userError);
    return NextResponse.json({ error: 'ユーザーの登録に失敗しました' }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
