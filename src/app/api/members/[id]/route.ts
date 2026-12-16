import { NextRequest, NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/admin';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { MANAGE_ROLES } from '@/lib/auth/session';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string }> };

const NOT_FOUND_MESSAGE = 'メンバーが見つかりません';

/** メンバーの権限を変更する */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(MANAGE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { session, audit } = auth;

  // 自分自身の権限は変更不可
  if (id === session.userId) {
    return NextResponse.json({ error: '自分の権限は変更できません' }, { status: 400 });
  }

  const body = await request.json();
  const { role } = body;

  if (!role || !['editor', 'viewer'].includes(role)) {
    return NextResponse.json({ error: '権限が不正です' }, { status: 400 });
  }

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しないメンバーとして 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const adminClient = createAdminClient(audit);

  const { data, error } = await adminClient
    .from('memberships')
    .update({ role })
    .eq('user_id', id)
    .eq('org_id', session.orgId)
    .select('user_id');

  if (error) {
    return serverError(error);
  }

  // 0 件（別の会のメンバー・存在しない・既に外された）は 404
  if (!data || data.length === 0) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}

/** メンバーを削除する */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(MANAGE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { session, audit } = auth;

  // 自分自身は削除不可
  if (id === session.userId) {
    return NextResponse.json({ error: '自分自身は削除できません' }, { status: 400 });
  }

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しないメンバーとして 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const adminClient = createAdminClient(audit);

  // このかるた会の membership のみ削除する。
  // 他のかるた会に所属している可能性があるため auth ユーザー自体は削除しない。
  const { data, error: membershipError } = await adminClient
    .from('memberships')
    .delete()
    .eq('user_id', id)
    .eq('org_id', session.orgId)
    .select('user_id');

  if (membershipError) {
    return serverError(membershipError);
  }

  // 0 件（別の会のメンバー・存在しない・既に外された）は 404
  if (!data || data.length === 0) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
