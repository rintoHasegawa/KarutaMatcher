import { NextRequest, NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/admin';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { MANAGE_ROLES } from '@/lib/auth/session';

type RouteParams = { params: Promise<{ id: string }> };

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
    .from('memberships')
    .update({ role })
    .eq('user_id', id)
    .eq('org_id', session.orgId);

  if (error) {
    return serverError(error);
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

  // このかるた会の membership のみ削除する。
  // 他のかるた会に所属している可能性があるため auth ユーザー自体は削除しない。
  const { error: membershipError } = await adminClient
    .from('memberships')
    .delete()
    .eq('user_id', id)
    .eq('org_id', session.orgId);

  if (membershipError) {
    return serverError(membershipError);
  }

  return NextResponse.json({ success: true });
}
