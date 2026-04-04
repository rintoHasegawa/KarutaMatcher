import { NextRequest, NextResponse } from 'next/server';

import { ORG_NAME_MAX_LENGTH } from '@/constants/organization';
import { createAdminClient } from '@/lib/supabase/admin';

/** 新規登録: org 作成 + master ユーザー作成 */
export async function POST(request: NextRequest) {
  const body = await request.json();
  const { orgName, email, password } = body;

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

  if (!email || typeof email !== 'string') {
    return NextResponse.json({ error: 'メールアドレスは必須です' }, { status: 400 });
  }

  if (!password || typeof password !== 'string' || password.length < 6) {
    return NextResponse.json({ error: 'パスワードは6文字以上で入力してください' }, { status: 400 });
  }

  const supabase = createAdminClient();

  // 1. Supabase Auth にユーザー作成
  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: false,
  });

  if (authError) {
    if (authError.message.includes('already been registered')) {
      return NextResponse.json({ error: 'このメールアドレスは既に登録されています' }, { status: 400 });
    }
    return NextResponse.json({ error: authError.message }, { status: 500 });
  }

  const userId = authData.user.id;

  // 2. かるた会を作成
  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .insert({ name: orgName.trim() })
    .select('id')
    .single();

  if (orgError) {
    // ロールバック: auth ユーザーを削除
    await supabase.auth.admin.deleteUser(userId);
    return NextResponse.json({ error: 'かるた会の作成に失敗しました' }, { status: 500 });
  }

  // 3. users テーブルに master として登録
  const { error: userError } = await supabase.from('users').insert({
    id: userId,
    org_id: org.id,
    role: 'master',
  });

  if (userError) {
    // ロールバック
    await supabase.from('organizations').delete().eq('id', org.id);
    await supabase.auth.admin.deleteUser(userId);
    return NextResponse.json({ error: 'ユーザーの登録に失敗しました' }, { status: 500 });
  }

  // 4. 確認メールを送信（ローカルでは Inbucket で確認可能）
  await supabase.auth.admin.generateLink({
    type: 'signup',
    email,
    password,
    options: {
      redirectTo: `${request.nextUrl.origin}/auth/callback`,
    },
  });

  return NextResponse.json({ emailConfirmation: true });
}
