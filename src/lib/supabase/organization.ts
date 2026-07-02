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
