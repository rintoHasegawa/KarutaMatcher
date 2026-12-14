import { describe, expect, test } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { isOrgGradeOption } from './organization';

/**
 * 仕様（SPEC_02「マルチテナント」）: 選手の区分 ID は，対象かるた会のテンプレートの template_id で確かめる
 * （grade_options は org_id を持たない）．テンプレートが未設定の会では，どの区分もこの会のものではない．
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
