import { NextRequest, NextResponse } from 'next/server';

import { MEMBER_MESSAGES } from '@/constants/messages';
import { createAdminClient } from '@/lib/supabase/admin';
import { findAuthUserByEmail, listAllAuthUsers } from '@/lib/supabase/auth-user';
import { authenticate } from '@/lib/auth/authenticate';
import { memberPlayerDbErrorResponse, validateMemberPlayer } from '@/lib/api/member-player';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { MANAGE_ROLES } from '@/lib/auth/session';

/**
 * メールアドレスの形．@ の前後に文字があり空白を含まないことだけを確かめる
 * （細かい規則は Supabase Auth が判定する．正しいアドレスを誤って拒否しないため）
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

/** メンバー一覧を取得する */
export async function GET() {
  const auth = await authenticate(MANAGE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { data, error } = await supabase
    .from('memberships')
    .select('user_id, role, created_at, player_id, players(name)')
    .eq('org_id', session.orgId)
    .order('created_at', { ascending: true });

  if (error) {
    return serverError(error);
  }

  // auth.users からメールアドレスを一括取得
  const adminClient = createAdminClient();
  const { users: authUsers, error: usersError } = await listAllAuthUsers(adminClient);
  // メールアドレスが引けなくても，権限・選手の管理はできるよう一覧は返す
  if (usersError) console.error('Failed to list auth users:', usersError);
  const emailMap = new Map(authUsers.map((u) => [u.id, u.email ?? '']));

  const members = data.map((m) => ({
    id: m.user_id,
    email: emailMap.get(m.user_id) ?? '',
    role: m.role,
    createdAt: m.created_at,
    playerId: m.player_id,
    playerName: m.players?.name ?? null,
  }));

  return NextResponse.json(members);
}

/**
 * 登録に失敗した招待で作られた認証ユーザーを削除する。
 * 同じ人の招待が同時に行われると、先の招待が作って所属も付けたユーザーを「新しく作った」と
 * 取り違えうるため、どこかのかるた会に所属している（または確かめられない）ときは削除しない。
 */
async function rollbackInvitedUser(
  adminClient: ReturnType<typeof createAdminClient>,
  userId: string,
): Promise<void> {
  const { data, error } = await adminClient
    .from('memberships')
    .select('org_id')
    .eq('user_id', userId)
    .limit(1);
  if (error || (data ?? []).length > 0) {
    console.error('Skipped deleting the invited user on rollback:', userId, error);
    return;
  }
  const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
  if (deleteError) console.error('Failed to delete the invited user on rollback:', deleteError);
}

/**
 * メンバーを追加する（どの選手のアカウントかを必ず指定する）。
 * 未登録の人・招待メールのリンクをまだ開いていない人には招待メールを送り、
 * 登録済みの人はメールを送らずそのまま所属させる（応答の invited で区別する）。
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(MANAGE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { role, playerId } = body;

  // 前後の空白は，登録済みの人を探すとき（findAuthUserByEmail）と同じく区別しない
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  if (!email) {
    return NextResponse.json({ error: 'メールアドレスは必須です' }, { status: 400 });
  }
  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json({ error: MEMBER_MESSAGES.invalidEmail }, { status: 400 });
  }

  if (typeof role !== 'string' || !['editor', 'viewer'].includes(role)) {
    return NextResponse.json({ error: '権限が不正です' }, { status: 400 });
  }

  if (!playerId) {
    return NextResponse.json({ error: '選手は必須です' }, { status: 400 });
  }

  // 招待メールを送った後に選手の誤りで失敗しないよう，先に確かめる
  const playerError = await validateMemberPlayer(supabase, session.orgId, playerId, null);
  if (playerError) return playerError;

  const adminClient = createAdminClient(audit);

  // 招待より先に探す．招待は，招待済みで未確認の人には再送して既存のユーザーを返すため，
  // 応答だけでは「今回新しく作ったユーザーか」（＝失敗時に削除してよいか）が分からない
  const { user: existingUser, error: findError } = await findAuthUserByEmail(adminClient, email);
  if (findError) return serverError(findError);

  if (existingUser) {
    // 既存のロール・選手を上書きせず，招待メールも送らずに拒否する
    const { data: current, error: currentError } = await supabase
      .from('memberships')
      .select('user_id')
      .eq('org_id', session.orgId)
      .eq('user_id', existingUser.id)
      .maybeSingle();
    if (currentError) return serverError(currentError);
    if (current) {
      return NextResponse.json({ error: MEMBER_MESSAGES.alreadyMember }, { status: 409 });
    }
  }

  // 登録済み（確認済み）の人には招待メールを送れない（Supabase Auth がエラーにする）
  const invited = !existingUser?.email_confirmed_at;
  let userId: string;

  if (existingUser && !invited) {
    userId = existingUser.id;
  } else {
    const { data: inviteData, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(
      email,
      { redirectTo: `${request.nextUrl.origin}/auth/callback` },
    );

    if (inviteError) {
      // 上で探してから招待するまでの間に登録された場合．もう一度送れば登録済みの人として追加される
      if (inviteError.code === 'email_exists' || inviteError.message.includes('already been registered')) {
        return NextResponse.json({ error: MEMBER_MESSAGES.justRegistered }, { status: 409 });
      }
      if (inviteError.code === 'validation_failed') {
        return NextResponse.json({ error: MEMBER_MESSAGES.invalidEmail }, { status: 400 });
      }
      return serverError(inviteError);
    }
    userId = inviteData.user.id;
  }

  // users 行（プロフィール橋渡し）を冪等に確保してから，この org のメンバーとして登録する
  const { error: userRowError } = await adminClient
    .from('users')
    .upsert({ id: userId }, { onConflict: 'id' });
  const { error: membershipError } = userRowError
    ? { error: userRowError }
    : await adminClient.from('memberships').insert({
        user_id: userId,
        org_id: session.orgId,
        role,
        player_id: playerId as string,
      });

  if (membershipError) {
    console.error('Failed to add member:', membershipError);
    // 前からいる人のアカウントは他のかるた会でも使われるため，削除するのは今回作ったユーザーだけ
    if (!existingUser) await rollbackInvitedUser(adminClient, userId);

    if (membershipError.message.includes('memberships_user_id_org_id_key')) {
      return NextResponse.json({ error: MEMBER_MESSAGES.alreadyMember }, { status: 409 });
    }
    return (
      memberPlayerDbErrorResponse(membershipError) ??
      NextResponse.json({ error: 'メンバーの登録に失敗しました' }, { status: 500 })
    );
  }

  // 招待メールを送ったときだけ invitations にも記録する（登録済みの人の追加は変更履歴に残る）
  if (invited) {
    const { error: invitationError } = await supabase.from('invitations').insert({
      org_id: session.orgId,
      email,
      role,
      invited_by: session.userId,
    });
    // 招待と所属の登録は済んでいるため成功として返す．details には行の値（招待先のメールアドレス）が
    // 入りうるので，エラーをそのまま出さず code と message だけを残す
    if (invitationError) {
      console.error('Failed to record invitation:', {
        code: invitationError.code,
        message: invitationError.message,
      });
    }
  }

  return NextResponse.json({ success: true, invited }, { status: 201 });
}
