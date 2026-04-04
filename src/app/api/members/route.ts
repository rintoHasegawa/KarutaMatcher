import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth, requireRole } from '@/lib/auth/session';
import type { UserRole } from '@/lib/auth/session';

const MANAGE_ROLES: UserRole[] = ['admin', 'master'];

/** メンバー一覧を取得する */
export async function GET() {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, MANAGE_ROLES);
  if (roleError) return roleError;

  const { data, error } = await supabase
    .from('users')
    .select('id, role, created_at')
    .eq('org_id', session.orgId)
    .order('created_at', { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // auth.users からメールアドレスを取得（admin client が必要）
  const adminClient = createAdminClient();
  const userIds = data.map((u) => u.id);

  const members = await Promise.all(
    data.map(async (u) => {
      const { data: authUser } = await adminClient.auth.admin.getUserById(u.id);
      return {
        id: u.id,
        email: authUser?.user?.email ?? '',
        role: u.role,
        createdAt: u.created_at,
      };
    }),
  );

  return NextResponse.json(members);
}

/** メンバーを招待する */
export async function POST(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, MANAGE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();
  const { email, role } = body;

  if (!email || typeof email !== 'string') {
    return NextResponse.json({ error: 'メールアドレスは必須です' }, { status: 400 });
  }

  if (!role || !['editor', 'viewer'].includes(role)) {
    return NextResponse.json({ error: '権限が不正です' }, { status: 400 });
  }

  const adminClient = createAdminClient();

  // 招待メールを送信（Supabase Auth の invite 機能を使用）
  const { data: inviteData, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(
    email,
    { redirectTo: `${request.nextUrl.origin}/auth/callback` },
  );

  if (inviteError) {
    if (inviteError.message.includes('already been registered')) {
      return NextResponse.json({ error: 'このメールアドレスは既に登録されています' }, { status: 400 });
    }
    return NextResponse.json({ error: inviteError.message }, { status: 500 });
  }

  // users テーブルに登録
  const { error: userError } = await adminClient.from('users').insert({
    id: inviteData.user.id,
    org_id: session.orgId,
    role,
  });

  if (userError) {
    // ロールバック
    await adminClient.auth.admin.deleteUser(inviteData.user.id);
    return NextResponse.json({ error: 'メンバーの登録に失敗しました' }, { status: 500 });
  }

  // invitations テーブルにも記録
  await supabase.from('invitations').insert({
    org_id: session.orgId,
    email,
    role,
    invited_by: session.userId,
  });

  return NextResponse.json({ success: true }, { status: 201 });
}
