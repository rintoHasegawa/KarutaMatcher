import { NextRequest, NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/admin';
import { authenticate } from '@/lib/auth/authenticate';
import { memberPlayerDbErrorResponse, validateMemberPlayer } from '@/lib/api/member-player';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { MANAGE_ROLES } from '@/lib/auth/session';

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
  const { data: authUsers } = await adminClient.auth.admin.listUsers();
  const emailMap = new Map(
    (authUsers?.users ?? []).map((u) => [u.id, u.email ?? '']),
  );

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

/** メンバーを招待する（どの選手のアカウントかを必ず指定する） */
export async function POST(request: NextRequest) {
  const auth = await authenticate(MANAGE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { email, role, playerId } = body;

  if (!email || typeof email !== 'string') {
    return NextResponse.json({ error: 'メールアドレスは必須です' }, { status: 400 });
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

  // 招待メールを送信（Supabase Auth の invite 機能を使用）
  const { data: inviteData, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(
    email,
    { redirectTo: `${request.nextUrl.origin}/auth/callback` },
  );

  if (inviteError) {
    if (inviteError.message.includes('already been registered')) {
      return NextResponse.json({ error: 'このメールアドレスは既に登録されています' }, { status: 400 });
    }
    return serverError(inviteError);
  }

  // 招待ユーザーの users 行（プロフィール橋渡し）を冪等に確保する
  await adminClient.from('users').upsert(
    { id: inviteData.user.id },
    { onConflict: 'id' },
  );

  // memberships にこの org のメンバーとして登録
  const { error: membershipError } = await adminClient.from('memberships').insert({
    user_id: inviteData.user.id,
    org_id: session.orgId,
    role,
    player_id: playerId as string,
  });

  if (membershipError) {
    // ロールバック
    await adminClient.auth.admin.deleteUser(inviteData.user.id);
    return (
      memberPlayerDbErrorResponse(membershipError) ??
      NextResponse.json({ error: 'メンバーの登録に失敗しました' }, { status: 500 })
    );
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
