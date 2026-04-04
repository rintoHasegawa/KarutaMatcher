import { NextRequest, NextResponse } from 'next/server';

import { PLAYER_NAME_MAX_LENGTH, PLAYER_NAME_KANA_MAX_LENGTH } from '@/constants/player';
import { RANKS } from '@/constants/rank';
import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';

type RouteParams = { params: Promise<{ id: string }> };

/** 選手を 1 件取得する */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;

  const { data, error } = await supabase
    .from('players')
    .select('*, grade_options(label)')
    .eq('id', id)
    .is('deleted_at', null)
    .single();

  if (error) {
    return NextResponse.json({ error: '選手が見つかりません' }, { status: 404 });
  }

  return NextResponse.json(data);
}

/** 選手を更新する */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();

  const { name, nameKana, rank, gradeOptionId, isGuest, isActive, guestOrgName } = body;

  if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) {
    return NextResponse.json({ error: '名前は必須です' }, { status: 400 });
  }

  if (name !== undefined && typeof name === 'string' && name.trim().length > PLAYER_NAME_MAX_LENGTH) {
    return NextResponse.json({ error: `名前は${PLAYER_NAME_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  if (nameKana !== undefined && (typeof nameKana !== 'string' || nameKana.trim() === '')) {
    return NextResponse.json({ error: 'ナマエ（カナ）は必須です' }, { status: 400 });
  }

  if (nameKana !== undefined && typeof nameKana === 'string' && nameKana.trim().length > PLAYER_NAME_KANA_MAX_LENGTH) {
    return NextResponse.json({ error: `ナマエ（カナ）は${PLAYER_NAME_KANA_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  if (rank !== undefined && !RANKS.includes(rank)) {
    return NextResponse.json({ error: '級が不正です' }, { status: 400 });
  }

  const updateData: Record<string, unknown> = { updated_by: session.userId };
  if (name !== undefined) updateData.name = name.trim();
  if (nameKana !== undefined) updateData.name_kana = nameKana.trim();
  if (rank !== undefined) updateData.rank = rank;
  if (gradeOptionId !== undefined) updateData.grade_option_id = gradeOptionId;
  if (isActive !== undefined) updateData.is_active = isActive;
  if (isGuest !== undefined) {
    updateData.is_guest = isGuest;
    updateData.guest_org_name = isGuest ? guestOrgName?.trim() || null : null;
  }
  if (guestOrgName !== undefined && isGuest === undefined) {
    updateData.guest_org_name = guestOrgName?.trim() || null;
  }

  const { data, error } = await supabase
    .from('players')
    .update(updateData)
    .eq('id', id)
    .is('deleted_at', null)
    .select('*, grade_options(label)')
    .single();

  if (error) {
    return NextResponse.json({ error: '更新に失敗しました' }, { status: 500 });
  }

  return NextResponse.json(data);
}

/** 選手をソフトデリートする */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const { error } = await supabase
    .from('players')
    .update({ deleted_at: new Date().toISOString(), updated_by: session.userId })
    .eq('id', id)
    .is('deleted_at', null);

  if (error) {
    return NextResponse.json({ error: '削除に失敗しました' }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
