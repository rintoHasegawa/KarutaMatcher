import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

import { serverError } from '@/lib/api/response';
import { isOrgGradeOption } from '@/lib/supabase/organization';
import type { Database } from '@/types/database';
import { isUuid } from '@/utils/uuid';

/** 区分の指定がこの会のテンプレートの区分でないときに API が返すメッセージ */
export const INVALID_GRADE_OPTION_MESSAGE = '区分の指定が不正です';

/**
 * 選手に付ける区分の ID を検証し，保存する値（未指定・null・空は未設定の null）を返す。
 * 指定されていれば，この会のテンプレートの区分かを DB で確かめる
 * （RLS は所属するどの会のテンプレートの区分も通すため）。
 *
 * @returns 問題があればエラーレスポンス（指定の誤りは 400，問い合わせの失敗は 500）
 */
export async function resolvePlayerGradeOption(
  supabase: SupabaseClient<Database>,
  orgId: string,
  value: unknown,
): Promise<{ gradeOptionId: string | null } | NextResponse> {
  if (value === undefined || value === null || value === '') return { gradeOptionId: null };

  // UUID の形でない ID は DB に問い合わせると 500 になるため，問い合わせる前に弾く
  if (!isUuid(value)) {
    return NextResponse.json({ error: INVALID_GRADE_OPTION_MESSAGE }, { status: 400 });
  }

  const { owned, error } = await isOrgGradeOption(supabase, orgId, value);
  if (error) return serverError(error);
  if (!owned) return NextResponse.json({ error: INVALID_GRADE_OPTION_MESSAGE }, { status: 400 });

  return { gradeOptionId: value };
}
