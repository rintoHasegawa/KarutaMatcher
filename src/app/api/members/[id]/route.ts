import { NextRequest, NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/admin';
import { authenticate } from '@/lib/auth/authenticate';
import { memberPlayerDbErrorResponse, validateMemberPlayer } from '@/lib/api/member-player';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { MANAGE_ROLES } from '@/lib/auth/session';
import type { UserRole } from '@/lib/auth/roles';
import type { TablesUpdate } from '@/types/database';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string }> };

const NOT_FOUND_MESSAGE = 'メンバーが見つかりません';

/**
 * アプリから権限変更・削除できるロール（付与できるロールも同じ）。
 * master / admin の行は変更・削除させない（master が別の master やサービス管理者を
 * 降格・除名して会を乗っ取れてしまうため）。昇格・譲渡は SQL コンソールで運用する。
 */
const MUTABLE_ROLES: UserRole[] = ['editor', 'viewer'];

const PROTECTED_ROLE_MESSAGE = 'マスター・管理者の権限は変更・削除できません';

type TargetCheck = { ok: true } | { ok: false; response: NextResponse };

/**
 * 対象メンバーがこのかるた会に所属し、変更・削除してよいロールかを確かめる。
 * 別の会のメンバー・存在しないメンバーは存在を明かさないよう 404、master / admin は 403。
 */
async function checkTarget(
  adminClient: ReturnType<typeof createAdminClient>,
  userId: string,
  orgId: string,
): Promise<TargetCheck> {
  const { data, error } = await adminClient
    .from('memberships')
    .select('role')
    .eq('user_id', userId)
    .eq('org_id', orgId)
    .maybeSingle();

  if (error) {
    return { ok: false, response: serverError(error) };
  }
  if (!data) {
    return { ok: false, response: NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 }) };
  }
  if (!MUTABLE_ROLES.includes(data.role as UserRole)) {
    return { ok: false, response: NextResponse.json({ error: PROTECTED_ROLE_MESSAGE }, { status: 403 }) };
  }
  return { ok: true };
}

/**
 * メンバーの権限（role）・結びつける選手（playerId．null で未設定に戻す）を変更する．
 * 指定した項目だけを変える（どちらか 1 つは必須）
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(MANAGE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const { role, playerId } = body;
  const isSelf = id === session.userId;
  const updateData: TablesUpdate<'memberships'> = {};

  // 選手だけの変更でなければ権限の変更として検証する（どちらも無い場合もここで弾く）
  if (role !== undefined || playerId === undefined) {
    // 自分自身の権限は変更不可
    if (isSelf) {
      return NextResponse.json({ error: '自分の権限は変更できません' }, { status: 400 });
    }
    if (typeof role !== 'string' || !MUTABLE_ROLES.includes(role as UserRole)) {
      return NextResponse.json({ error: '権限が不正です' }, { status: 400 });
    }
    updateData.role = role;
  }

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しないメンバーとして 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const adminClient = createAdminClient(audit);

  // 自分の選手は master / admin 自身が設定する（ほかの master / admin からは変えられないため，
  // 認めないとかるた会の作成者がずっと未設定になる）。自分の所属・ロールは authenticate で確認済み
  if (!isSelf) {
    const target = await checkTarget(adminClient, id, session.orgId);
    if (!target.ok) return target.response;
  }

  if (playerId !== undefined) {
    if (playerId !== null) {
      const playerError = await validateMemberPlayer(supabase, session.orgId, playerId, id);
      if (playerError) return playerError;
    }
    updateData.player_id = playerId as string | null;
  }

  // 読み取りと更新の間に対象のロールが変わった場合に備え、更新でもロールで絞る
  const { data, error } = await adminClient
    .from('memberships')
    .update(updateData)
    .eq('user_id', id)
    .eq('org_id', session.orgId)
    .in('role', isSelf ? MANAGE_ROLES : MUTABLE_ROLES)
    .select('user_id');

  if (error) {
    return memberPlayerDbErrorResponse(error) ?? serverError(error);
  }

  // 0 件（読み取り後に外された・ロールが変わった）は 404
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

  const target = await checkTarget(adminClient, id, session.orgId);
  if (!target.ok) return target.response;

  // このかるた会の membership のみ削除する。
  // 他のかるた会に所属している可能性があるため auth ユーザー自体は削除しない。
  // 読み取りと削除の間に対象が master に昇格された場合に備え、削除でもロールで絞る。
  const { data, error: membershipError } = await adminClient
    .from('memberships')
    .delete()
    .eq('user_id', id)
    .eq('org_id', session.orgId)
    .in('role', MUTABLE_ROLES)
    .select('user_id');

  if (membershipError) {
    return serverError(membershipError);
  }

  // 0 件（読み取り後に外された・ロールが変わった）は 404
  if (!data || data.length === 0) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
