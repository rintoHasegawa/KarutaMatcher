import { NextRequest, NextResponse } from 'next/server';

import { ORG_NAME_MAX_LENGTH } from '@/constants/organization';
import { serverError } from '@/lib/api/response';
import { createAdminClient } from '@/lib/supabase/admin';
import { createApiClient } from '@/lib/supabase/api';

/**
 * 自分が所属するかるた会の一覧を返す（org id・名前・自分のロール）。
 * かるた会一覧ハブ（/organizations）で使用する。アクティブ org には依存しない。
 */
export async function GET() {
  const supabase = await createApiClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  const { data, error } = await supabase
    .from('memberships')
    .select('org_id, role, organizations(name)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true });

  if (error) {
    return serverError(error);
  }

  const organizations = data.map((m) => ({
    id: m.org_id,
    // Supabase の埋め込みリレーションは配列/単体いずれの型にもなりうるため吸収する
    name:
      (Array.isArray(m.organizations)
        ? m.organizations[0]?.name
        : (m.organizations as { name: string } | null)?.name) ?? '',
    role: m.role,
  }));

  return NextResponse.json(organizations);
}

/**
 * かるた会を新規作成し、作成者を master として membership に追加する。
 * 複数作成を許可するため「既に所属」による重複拒否は行わない。
 */
export async function POST(request: NextRequest) {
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

  if (!orgName || typeof orgName !== 'string' || orgName.trim() === '') {
    return NextResponse.json({ error: 'かるた会名は必須です' }, { status: 400 });
  }

  if (orgName.trim().length > ORG_NAME_MAX_LENGTH) {
    return NextResponse.json(
      { error: `かるた会名は${ORG_NAME_MAX_LENGTH}文字以内で入力してください` },
      { status: 400 },
    );
  }

  // 作成者を変更履歴の操作者として残す（service role の書き込みには利用者が載らないため）
  const admin = createAdminClient({ actorId: user.id, operationId: crypto.randomUUID() });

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

  // 2. auth ユーザーとの橋渡し用に users 行を確保（複数会に対応するため冪等に）
  const { error: userRowError } = await admin
    .from('users')
    .upsert({ id: user.id }, { onConflict: 'id' });

  if (userRowError) {
    await admin.from('organizations').delete().eq('id', org.id);
    console.error('Failed to ensure user row:', userRowError);
    return NextResponse.json({ error: 'ユーザーの登録に失敗しました' }, { status: 500 });
  }

  // 3. 作成者を master として membership に追加
  const { error: membershipError } = await admin.from('memberships').insert({
    user_id: user.id,
    org_id: org.id,
    role: 'master',
  });

  if (membershipError) {
    // ロールバック: org を削除（membership は付いていない）
    await admin.from('organizations').delete().eq('id', org.id);
    console.error('Failed to create membership:', membershipError);
    return NextResponse.json({ error: 'ユーザーの登録に失敗しました' }, { status: 500 });
  }

  return NextResponse.json({ id: org.id }, { status: 201 });
}
