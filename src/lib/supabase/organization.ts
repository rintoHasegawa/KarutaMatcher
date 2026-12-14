import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

/**
 * かるた会（organization）に紐づく区分テンプレート ID を取得する。
 *
 * 取得クエリのみを共通化し、エラー時・未設定時の応答は呼び出し側の責務とする
 * （呼び出し側ごとに挙動が異なるため。例: 未設定時に空配列を返す / 400 を返す 等）。
 *
 * @returns templateId は未設定なら null。error は取得時のエラー（無ければ null）。
 */
export async function fetchOrgTemplateId(
  supabase: SupabaseClient<Database>,
  orgId: string,
): Promise<{ templateId: string | null; error: PostgrestError | null }> {
  const { data, error } = await supabase
    .from('organizations')
    .select('grade_template_id')
    .eq('id', orgId)
    .single();

  return { templateId: data?.grade_template_id ?? null, error };
}

/**
 * 区分（grade_options）の ID が、orgId のかるた会のテンプレートの区分かを確かめる。
 *
 * 選手の登録・更新で受け取った区分 ID が別の会のテンプレートのものでないかを
 * 検証するために使う（grade_options は org_id を持たず、RLS は所属するどの会の
 * テンプレートの区分も通すため）。テンプレートが未設定の会では常に false。
 *
 * @returns owned はこの会の区分なら true。error は取得時のエラー（無ければ null）。
 */
export async function isOrgGradeOption(
  supabase: SupabaseClient<Database>,
  orgId: string,
  gradeOptionId: string,
): Promise<{ owned: boolean; error: PostgrestError | null }> {
  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, orgId);
  if (orgError) return { owned: false, error: orgError };
  if (!templateId) return { owned: false, error: null };

  const { data, error } = await supabase
    .from('grade_options')
    .select('id')
    .eq('id', gradeOptionId)
    .eq('template_id', templateId)
    .maybeSingle();

  return { owned: !!data, error };
}
