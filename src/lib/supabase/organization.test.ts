import { describe, expect, test } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { isOrgGradeOption, updateOrganization } from './organization';

/**
 * 仕様（SPEC_02「マルチテナント」）: 選手の区分 ID は，対象かるた会のテンプレートの template_id で確かめる
 * （grade_options は org_id を持たない）．テンプレートが未設定の会では，どの区分もこの会のものではない．
 *
 * 仕様（SPEC_02「権限ごとの操作範囲」．Issue #163）:
 * organizations の更新が RLS で弾かれると Supabase はエラーを返さず 0 行更新になる．
 * 0 行だった場合も成功扱いにしない（呼び出し側の API は 500 を返す）．
 */
function asClient(mock: ReturnType<typeof createMockSupabaseClient>) {
  return mock as unknown as SupabaseClient<Database>;
}

describe('isOrgGradeOption', () => {
  test('この会のテンプレートの区分なら owned: true（会のテンプレートと区分 ID で絞り込む）', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: { id: 'g1' } }],
      },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'g1');

    expect(result).toEqual({ owned: true, error: null });
    expect(mock.calls.organizations.eq).toContainEqual(['id', 'org-A']);
    expect(mock.calls.grade_options.eq).toContainEqual(['id', 'g1']);
    expect(mock.calls.grade_options.eq).toContainEqual(['template_id', 't1']);
  });

  test('別の会のテンプレートの区分（絞り込みで 0 件）なら owned: false', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: null }],
      },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'other-org-grade');

    expect(result).toEqual({ owned: false, error: null });
  });

  test('テンプレート未設定の会では区分を問い合わせず owned: false', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: null } }],
        grade_options: [{ data: { id: 'g1' } }],
      },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'g1');

    expect(result).toEqual({ owned: false, error: null });
    expect(mock.calls.grade_options).toBeUndefined();
  });

  test('かるた会の取得でエラーなら owned: false と error を返し，区分を問い合わせない', async () => {
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: null, error: { message: 'org fail' } }] },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'g1');

    expect(result.owned).toBe(false);
    expect(result.error).toEqual({ message: 'org fail' });
    expect(mock.calls.grade_options).toBeUndefined();
  });

  test('区分の取得でエラーなら owned: false と error を返す', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: null, error: { message: 'grade fail' } }],
      },
    });

    const result = await isOrgGradeOption(asClient(mock), 'org-A', 'g1');

    expect(result.owned).toBe(false);
    expect(result.error).toEqual({ message: 'grade fail' });
  });
});

describe('updateOrganization', () => {
  test('指定したかるた会の行を指定値で更新し，1 行更新できれば error は null', async () => {
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: [{ id: 'org-A' }], error: null }] },
    });

    const result = await updateOrganization(asClient(mock), 'org-A', { sort_order: ['rank', 'name', 'grade'] });

    expect(result.error).toBeNull();
    expect(mock.calls.organizations.update[0][0]).toEqual({ sort_order: ['rank', 'name', 'grade'] });
    expect(mock.calls.organizations.eq).toEqual([['id', 'org-A']]);
    // 更新件数を確認するため，更新した行を返させる
    expect(mock.calls.organizations.select).toBeDefined();
  });

  test('0 行更新（空配列）なら error を返す', async () => {
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: [], error: null }] },
    });

    const result = await updateOrganization(asClient(mock), 'org-A', { grade_template_id: null });

    expect(result.error).not.toBeNull();
    expect(typeof result.error?.message).toBe('string');
  });

  test('更新結果の data が null の場合も error を返す', async () => {
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: null, error: null }] },
    });

    const result = await updateOrganization(asClient(mock), 'org-A', { grade_template_id: null });

    expect(result.error).not.toBeNull();
  });

  test('Supabase がエラーを返した場合はそのエラーを返す', async () => {
    const dbError = { message: 'permission denied for table organizations' };
    const mock = createMockSupabaseClient({
      tables: { organizations: [{ data: null, error: dbError }] },
    });

    const result = await updateOrganization(asClient(mock), 'org-A', { grade_template_id: 't1' });

    expect(result.error).toEqual(dbError);
  });
});
