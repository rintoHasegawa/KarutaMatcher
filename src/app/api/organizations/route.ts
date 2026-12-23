import { NextResponse } from 'next/server';

import { ORGANIZATION_MESSAGES } from '@/constants/messages';
import { serverError } from '@/lib/api/response';
import { createApiClient } from '@/lib/supabase/api';
import { fetchUserOrganizations } from '@/lib/supabase/organization';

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

  const { organizations, error } = await fetchUserOrganizations(supabase, user.id);

  if (error) {
    return serverError(error);
  }

  return NextResponse.json(organizations);
}

/**
 * かるた会の作成は受け付けない（未ログインは 401、ログイン済みは常に 403）。
 * 誤ってたくさん作られるのを防ぐため、運営がスクリプト（scripts/create-org.mjs）で作る。
 * アプリには会をまたぐ「運営」のロールが無く（memberships.role は会ごと）、ここで運営だけを通すことはできない。
 */
export async function POST() {
  const supabase = await createApiClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  return NextResponse.json({ error: ORGANIZATION_MESSAGES.createForbidden }, { status: 403 });
}
