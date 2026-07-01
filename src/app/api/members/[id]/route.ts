import { NextRequest, NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/admin';
import { authenticate } from '@/lib/auth/authenticate';
import type { UserRole } from '@/lib/auth/session';

type RouteParams = { params: Promise<{ id: string }> };

const MANAGE_ROLES: UserRole[] = ['admin', 'master'];

/** メンバーの権限を変更する */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(MANAGE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;

  // 自分自身の権限は変更不可
  if (id === session.userId) {
    return NextResponse.json({ error: '自分の権限は変更できません' }, { status: 400 });
  }

  const body = await request.json();
  const { role } = body;

  if (!role || !['editor', 'viewer'].includes(role)) {
    return NextResponse.json({ error: '権限が不正です' }, { status: 400 });
  }

  const adminClient = createAdminClient();

  const { error } = await adminClient
    .from('users')
    .update({ role })
    .eq('id', id)
    .eq('org_id', session.orgId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}

/** メンバーを削除する */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(MANAGE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;

  // 自分自身は削除不可
  if (id === session.userId) {
    return NextResponse.json({ error: '自分自身は削除できません' }, { status: 400 });
  }

  const adminClient = createAdminClient();

  // users テーブルから削除
  const { error: userError } = await adminClient
    .from('users')
    .delete()
    .eq('id', id)
    .eq('org_id', session.orgId);

  if (userError) {
    return NextResponse.json({ error: userError.message }, { status: 500 });
  }

  // auth.users からも削除
  await adminClient.auth.admin.deleteUser(id);

  return NextResponse.json({ success: true });
}
