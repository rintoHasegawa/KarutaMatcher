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

/**
 * かるた会が今使っているテンプレートの区分の ID をすべて取得する（まとめて登録で，全員分を 1 回で検証するため）。
 *
 * @returns gradeOptionIds はテンプレートが未設定なら空。error は取得時のエラー（無ければ null）。
 */
export async function fetchOrgGradeOptionIds(
  supabase: SupabaseClient<Database>,
  orgId: string,
): Promise<{ gradeOptionIds: Set<string>; error: PostgrestError | null }> {
  const { templateId, error: orgError } = await fetchOrgTemplateId(supabase, orgId);
  if (orgError || !templateId) return { gradeOptionIds: new Set(), error: orgError };

  const { data, error } = await supabase.from('grade_options').select('id').eq('template_id', templateId);
  return { gradeOptionIds: new Set((data ?? []).map((g) => g.id)), error };
}

/**
 * かるた会（organization）の行を更新する。
 *
 * organizations の RLS（org_update）を満たさない場合、Supabase はエラーを返さず
 * 0 行更新として成功扱いにするため、更新件数を確認し 0 行ならエラーとして返す
 * （呼び出し側が「反映されていないのに成功」を返さないようにする）。
 *
 * @returns error は更新時のエラー、または 0 行更新を表すエラー（成功時は null）。
 */
export async function updateOrganization(
  supabase: SupabaseClient<Database>,
  orgId: string,
  values: Database['public']['Tables']['organizations']['Update'],
): Promise<{ error: { message: string } | null }> {
  const { data, error } = await supabase
    .from('organizations')
    .update(values)
    .eq('id', orgId)
    .select('id');

  if (error) return { error };
  if (!data || data.length === 0) {
    return { error: { message: `organizations update affected 0 rows (org_id: ${orgId})` } };
  }
  return { error: null };
}

/** {@link fetchUserOrganizations} が返すかるた会 1 件 */
export type UserOrganization = { id: string; name: string; role: string };

/**
 * ユーザーが所属するかるた会の一覧（かるた会 ID・名前・自分のロール．所属した順）を取得する。
 * かるた会一覧 API（GET /api/organizations）と MCP サーバーの list_organizations で共通に使う。
 *
 * @returns organizations は所属するかるた会（取得に失敗したときは null）。error は取得時のエラー（無ければ null）。
 */
export async function fetchUserOrganizations(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<{ organizations: UserOrganization[] | null; error: PostgrestError | null }> {
  const { data, error } = await supabase
    .from('memberships')
    .select('org_id, role, organizations(name)')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });

  if (error) {
    return { organizations: null, error };
  }

  const organizations = data.map((m) => ({
    id: m.org_id,
    // Supabase の埋め込みリレーションは配列/単体いずれの型にもなりうるため吸収する
    name:
      (Array.isArray(m.organizations)
        ? m.organizations[0]?.name
        : (m.organizations as { name: string } | null)?.name) ?? '',
    role: m.role,
  }));

  return { organizations, error: null };
}
