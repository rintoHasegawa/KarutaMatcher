import { NextRequest, NextResponse } from 'next/server';

import { MEMBER_MESSAGES } from '@/constants/messages';
import { createAdminClient } from '@/lib/supabase/admin';
import { authenticate } from '@/lib/auth/authenticate';
import { memberPlayerDbErrorResponse, validateMemberPlayer } from '@/lib/api/member-player';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { errorResponse, serverError } from '@/lib/api/response';
import { MANAGE_ROLES } from '@/lib/auth/session';
import type { UserRole } from '@/lib/auth/roles';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string }> };

/**
 * 削除できるロール（ほかのメンバーの選手を設定できるロールも同じ）。
 * master はいきなり削除させず、先に降格させる（誤操作で外すのを防ぎ、マスターが 0 人にならないことの
 * 確認を権限の変更 1 か所に集める）。admin（サービス管理者）は会のマスターから変更・削除させない。
 */
const MUTABLE_ROLES: UserRole[] = ['editor', 'viewer'];

/** 付与できるロール。admin はアプリから付与できない（招待で付けられるのは editor / viewer だけ） */
const ASSIGNABLE_ROLES: UserRole[] = ['master', 'editor', 'viewer'];

/** currentRole（画面が見ていた変更前の権限）として受け付ける値 */
const KNOWN_ROLES: UserRole[] = ['admin', ...ASSIGNABLE_ROLES];

/** change_member_role が拒否した理由（RAISE のメッセージ）と応答の対応 */
const ROLE_CHANGE_ERRORS: Record<string, { status: number; message: string }> = {
  member_role_actor_forbidden: { status: 403, message: MEMBER_MESSAGES.manageForbidden },
  member_role_target_not_found: { status: 404, message: MEMBER_MESSAGES.notFound },
  member_role_admin_protected: { status: 403, message: MEMBER_MESSAGES.adminProtected },
  member_role_player_protected: { status: 403, message: MEMBER_MESSAGES.masterPlayerForbidden },
  member_role_last_master: { status: 409, message: MEMBER_MESSAGES.lastMaster },
};

/** 対象メンバーの，このかるた会での今のロールを読む（所属していなければ data は null） */
async function fetchMemberRole(adminClient: ReturnType<typeof createAdminClient>, userId: string, orgId: string) {
  return adminClient
    .from('memberships')
    .select('role')
    .eq('user_id', userId)
    .eq('org_id', orgId)
    .maybeSingle();
}

/**
 * 画面が見ていた変更前の権限（currentRole）が今の権限と同じかを確かめ，違えば 409 を返す。
 * 一覧が古いまま操作すると，マスターになった人を編集メンバーのつもりで（確認なしに）降格できてしまうため。
 * 存在しないメンバー・admin はここでは判定せず，change_member_role の応答（404・403）に任せる。
 * @returns 続けてよければ null
 */
async function checkCurrentRole(
  adminClient: ReturnType<typeof createAdminClient>,
  userId: string,
  orgId: string,
  currentRole: UserRole,
): Promise<NextResponse | null> {
  const { data, error } = await fetchMemberRole(adminClient, userId, orgId);

  if (error) return serverError(error);
  if (!data || data.role === 'admin' || data.role === currentRole) return null;
  return errorResponse(409, MEMBER_MESSAGES.roleChangedByOther);
}

type TargetCheck = { ok: true } | { ok: false; response: NextResponse };

/**
 * 対象メンバーがこのかるた会に所属し、変更・削除してよいロールかを確かめる。
 * 別の会のメンバー・存在しないメンバーは存在を明かさないよう 404、master / admin は 403。
 * @param masterMessage - 対象が master のときのエラーメッセージ
 * @param adminMessage - 対象が admin のときのエラーメッセージ
 */
async function checkTarget(
  adminClient: ReturnType<typeof createAdminClient>,
  userId: string,
  orgId: string,
  masterMessage: string,
  adminMessage: string,
): Promise<TargetCheck> {
  const { data, error } = await fetchMemberRole(adminClient, userId, orgId);

  if (error) {
    return { ok: false, response: serverError(error) };
  }
  if (!data) {
    return { ok: false, response: errorResponse(404, MEMBER_MESSAGES.notFound) };
  }
  if (!MUTABLE_ROLES.includes(data.role as UserRole)) {
    return { ok: false, response: errorResponse(403, data.role === 'admin' ? adminMessage : masterMessage) };
  }
  return { ok: true };
}

/**
 * メンバーの権限（role）・結びつける選手（playerId．null で未設定に戻す）を変更する．
 * 指定した項目だけを変える（どちらか 1 つは必須）．
 * 自分の権限も変えられる（マスターを降りる）が，マスターが 0 人になる変更は 409．
 * 権限の変更に currentRole（画面が見ていた変更前の権限．省略可）を添えると，今の権限と違うとき何も変えずに 409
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

  const { role, playerId, currentRole } = body;

  // 選手だけの変更でなければ権限の変更として検証する（どちらも無い場合もここで弾く）
  const changesRole = role !== undefined || playerId === undefined;
  if (changesRole && !ASSIGNABLE_ROLES.includes(role as UserRole)) {
    return errorResponse(400, '権限が不正です');
  }

  if (changesRole && currentRole !== undefined && !KNOWN_ROLES.includes(currentRole as UserRole)) {
    return errorResponse(400, '権限が不正です');
  }

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しないメンバーとして 404
  if (!isUuid(id)) {
    return errorResponse(404, MEMBER_MESSAGES.notFound);
  }

  const adminClient = createAdminClient(audit);

  // 権限の変更は，対象・操作者のロールとマスターの人数の確認を DB 関数が更新と一緒に行う
  // （ここで先に数えても，同時に行われた変更とすれ違って 0 人になりうるため）
  if (changesRole) {
    if (playerId !== undefined && playerId !== null) {
      const playerError = await validateMemberPlayer(supabase, session.orgId, playerId, id);
      if (playerError) return playerError;
    }

    // 直後のすれ違いは残るが，古い一覧からの操作はここで止まる（0 人の防止は DB 関数が保証する）
    if (currentRole !== undefined) {
      const staleError = await checkCurrentRole(adminClient, id, session.orgId, currentRole as UserRole);
      if (staleError) return staleError;
    }

    const { error } = await adminClient.rpc('change_member_role', {
      p_org_id: session.orgId,
      p_actor_id: session.userId,
      p_user_id: id,
      p_role: role as UserRole,
      ...(playerId !== undefined && { p_set_player: true, p_player_id: playerId as string | null }),
    });
    if (error) {
      const known = ROLE_CHANGE_ERRORS[error.message];
      if (known) return errorResponse(known.status, known.message);
      return memberPlayerDbErrorResponse(error) ?? serverError(error);
    }
    return NextResponse.json({ success: true });
  }

  // 自分の選手は master / admin 自身が設定する（ほかの master / admin からは変えられないため，
  // 認めないとマスターがずっと未設定になる）。自分の所属・ロールは authenticate で確認済み
  const isSelf = id === session.userId;
  if (!isSelf) {
    const target = await checkTarget(
      adminClient,
      id,
      session.orgId,
      MEMBER_MESSAGES.masterPlayerForbidden,
      MEMBER_MESSAGES.masterPlayerForbidden,
    );
    if (!target.ok) return target.response;
  }

  if (playerId !== null) {
    const playerError = await validateMemberPlayer(supabase, session.orgId, playerId, id);
    if (playerError) return playerError;
  }

  // 読み取りと更新の間に対象のロールが変わった場合に備え、更新でもロールで絞る
  const { data, error } = await adminClient
    .from('memberships')
    .update({ player_id: playerId as string | null })
    .eq('user_id', id)
    .eq('org_id', session.orgId)
    .in('role', isSelf ? MANAGE_ROLES : MUTABLE_ROLES)
    .select('user_id');

  if (error) {
    return memberPlayerDbErrorResponse(error) ?? serverError(error);
  }

  // 0 件（読み取り後に外された・ロールが変わった）は 404
  if (!data || data.length === 0) {
    return errorResponse(404, MEMBER_MESSAGES.notFound);
  }

  return NextResponse.json({ success: true });
}

/** メンバーを削除する（master は先に降格してから．admin は削除できない） */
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
    return errorResponse(404, MEMBER_MESSAGES.notFound);
  }

  const adminClient = createAdminClient(audit);

  const target = await checkTarget(
    adminClient,
    id,
    session.orgId,
    MEMBER_MESSAGES.masterDeleteForbidden,
    MEMBER_MESSAGES.adminProtected,
  );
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
    return errorResponse(404, MEMBER_MESSAGES.notFound);
  }

  return NextResponse.json({ success: true });
}
